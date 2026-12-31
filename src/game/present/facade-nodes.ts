import { screenGlowOf } from "./screens/tv-light-nodes.ts";
import * as THREE from "three";
import {
  abs,
  attribute,
  Break,
  cameraWorldMatrix,
  clamp,
  cross,
  dFdx,
  dFdy,
  diffuseColor,
  distance,
  dot,
  Fn,
  float,
  floor,
  fract,
  If,
  instanceColor,
  int,
  ivec2,
  Loop,
  luminance,
  materialColor,
  materialEmissive,
  materialOpacity,
  materialRoughness,
  max,
  min,
  mix,
  mod,
  normalGeometry,
  normalize,
  normalView,
  normalViewGeometry,
  positionGeometry,
  positionLocal,
  positionView,
  screenCoordinate,
  select,
  smoothstep,
  step,
  texture,
  uniform,
  uniformArray,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
  vertexColor,
} from "three/tsl";
import { MeshStandardNodeMaterial, type Node, type NodeBuilder, type NodeMaterial } from "three/webgpu";
import { instanceMatrix, instanceScale } from "../vehicle/node-parts.ts";
import { SURFACE_REGION_ATTRIBUTE } from "../vehicle/material-class.ts";
import { layMapColour, layMapNormal } from "../vehicle/material-class-nodes.ts";
import { asNode, geometryFloat } from "../vehicle/car-look-stack.ts";
import { facadeGlow, followDraw, followFrame, layered, mapNormal, type LayeredRead } from "./draw-nodes.ts";
import { FADE_NOISE } from "./fade-doors.ts";
import { KIT_LOOK, KIT_NODE_PATCH } from "./facade-bays.ts";
import { TINT_ATTRIBUTE } from "./facade-bay-parts.ts";
import { FACADE_HOMES, FACADE_HOMES_FRAME, HOME_CELL_METRES, NO_POWER, texelOfShare } from "./facade-homes.ts";
import { GLASS_ALPHA_BELOW } from "./facade-kit-atlas.ts";
import { provideSignNodes } from "./feed-signs/feed-sign-nodes.ts";
import { FACADE_BACK_AT, FACADE_BACK_MAX, FACADE_DARK_AT, FACADE_DARK_MAX, FACADE_DEPTH_NODE_PATCH, FACADE_LOOK, FACADE_NODE_PATCH, FACADE_OPEN_AT, FACADE_OPEN_MAX, FACADE_OPEN_SLOT_FLOATS, FACADE_SHADOW, FACADE_SOURCES, LAYER, type FacadeSource } from "./facades.ts";
import { provideInteriorNodes } from "./interiors/interior-nodes.ts";
import { carryToPrevious } from "./velocity-nodes.ts";
import { WINDOW_ROOM } from "./window-rooms.ts";
import { provideSceneryAssetNodes } from "./scenery-asset-nodes.ts";

const FLAT = THREE.InterpolationSamplingType.FLAT;
/** A layer index is stored as a float: half a unit added before the cast rounds it to the integer it stands for. */
const LAYER_ROUNDING = 0.5;
/** The GLSL's own constants of the roof seed, the roof's tint and the slab rule: a block this far up is a parapet, a slab is laid in metres only up to this layer. */
const SEED_NORMAL_WEIGHTS = [0.37, 0.61] as const;
const ROOF_TINT = [0.88, 0.24, 3.1] as const;
const ROOF_PICK = [7.31, 0.17] as const;
const PARAPET_FROM_Y = 13.9;
const SLAB_LAYER_BELOW = 2.5;
/** The window cut's interleaved gradient noise. */
/** The home share's byte decode: a texel is 1 + share * steps, `NO_POWER` more without power. */
const SHARE_STEPS = texelOfShare(1) - 1;
const NO_HOME_BELOW = 0.002;
/** A kit window's turn-on ramp over the glow, and the seed's hash. */
const KIT_RAMP = { seed: 0.7, span: 0.2, hash: 7.3 } as const;
const NO_SHARE = 0.0001;

const openRows = Array.from({ length: FACADE_OPEN_MAX }, () => new THREE.Vector3());
const darkRows = Array.from({ length: FACADE_DARK_MAX }, () => new THREE.Vector2());
const backRows = Array.from({ length: FACADE_BACK_MAX }, () => new THREE.Vector2());
/** The listed buildings' rooms-built list, the shut shops' and the open back doors': each its own uniform buffer, copied from the arrays the world fills. */
const openAt = uniformArray<"vec3">(openRows, "vec3");
const darkAt = uniformArray<"vec2">(darkRows, "vec2");
const backAt = uniformArray<"vec2">(backRows, "vec2");

function copyOpenSlots(rows: THREE.Vector3[], slots: Float32Array): void {
  for (let at = 0; at < rows.length; at++) rows[at]!.set(slots[at * FACADE_OPEN_SLOT_FLOATS]!, slots[at * FACADE_OPEN_SLOT_FLOATS + 1]!, slots[at * FACADE_OPEN_SLOT_FLOATS + 2]!);
}

function copyPositions(rows: THREE.Vector2[], slots: Float32Array): void {
  const stride = slots.length / rows.length;
  for (let at = 0; at < rows.length; at++) rows[at]!.set(slots[at * stride]!, slots[at * stride + 1]!);
}

openAt.onFrameUpdate(() => copyOpenSlots(openRows, FACADE_OPEN_AT.value));
darkAt.onFrameUpdate(() => copyPositions(darkRows, FACADE_DARK_AT.value));
backAt.onFrameUpdate(() => copyPositions(backRows, FACADE_BACK_AT.value));

const homeMap = texture(FACADE_HOMES.value);
const homeFrame = followFrame(uniform(new THREE.Vector4()), () => FACADE_HOMES_FRAME.value);

const isInstanced = (builder: NodeBuilder): boolean => builder.object instanceof THREE.InstancedMesh;

/** The instance's own position on the ground plane (its matrix's translation), 0 for a mesh that is not instanced. */
const instanceOrigin = Fn((builder) => (isInstanced(builder) ? instanceMatrix().mul(vec4(0, 0, 0, 1)).xz : vec2(0)))();

/** The building an instance is, 0 to 1, from where it stands: what the roof lift, the roof covering and a kit house's seed come from. */
const buildingOf = (origin: Node<"vec2">): Node<"float"> => fract(dot(origin, vec2(...FACADE_LOOK.liftHash)));

/** The metres a parapet is raised on the instance's object axis: the lift the building's hash picks, for the vertices at or above the parapet. */
const roofLift = Fn((builder) => {
  if (!isInstanced(builder)) return vec3(0);
  const pick = int(fract(buildingOf(instanceOrigin).mul(FACADE_LOOK.liftPick[0]).add(FACADE_LOOK.liftPick[1])).mul(FACADE_LOOK.lifts.length));
  const metres = asNode(
    FACADE_LOOK.lifts.reduce<Node>((sum, lift, at) => (lift === 0 ? sum : select(pick.equal(at), float(lift), sum)), float(0)),
    "float",
  );
  // The GLSL lifts before the instance matrix, so the lift is carried along the matrix's own up axis.
  return instanceMatrix().mul(vec4(0, 1, 0, 0)).xyz.mul(metres.mul(step(PARAPET_FROM_Y, positionGeometry.y)));
})();

/** The parapet lift on the mesh's own position (the colour pass and the sun's shadow share it, as the GLSL's two programs do); last frame's position is lifted alike, so a roof is no motion. */
const liftedPosition = Fn((builder) => {
  carryToPrevious(builder, roofLift);
  return positionLocal.add(roofLift);
})();

/** A home style's position: its piece of wall in the back doorway (`BACK_DOORWAY`) shrinks to a point on an instance whose back door is open. The sun's shadow keeps that piece, as WebGL's does. */
const openedPosition = Fn((builder) => {
  const position = liftedPosition.toVar();
  if (isInstanced(builder) && builder.geometry.hasAttribute(SURFACE_REGION_ATTRIBUTE)) {
    const origin = instanceMatrix().mul(vec4(0, 0, 0, 1)).xyz.toVar();
    If(attribute(SURFACE_REGION_ATTRIBUTE, "vec3").z.lessThan(-0.5), () => {
      Loop(FACADE_BACK_MAX, ({ i }) => {
        If(distance(origin.xz, asNode(backAt.element(i), "vec2")).lessThan(FACADE_LOOK.openRadius), () => {
          position.assign(origin);
        });
      });
    });
  }
  return position;
})();

/** What a face reads of its building, in two varyings (the interstage limit is 16 locations): `flat` is the face's layer and relief share, how open the building is and whether it is a shut shop; `smooth` is the roof seed and the home texel. */
type FaceRows = { flat: Node<"vec4">; smooth: Node<"vec2"> };

/** The roof seed is the building's hash plus where the face points, so each face of a roof takes its own covering. */
function faceRows(extras: FacadeSource["extras"]): FaceRows {
  const flat = Fn((builder) => {
    const region = builder.geometry.hasAttribute(SURFACE_REGION_ATTRIBUTE) ? attribute(SURFACE_REGION_ATTRIBUTE, "vec3").xy : vec2(0);
    const open = extras.open ? listedOpenness(instanceOrigin) : float(0);
    const dark = extras.dark ? listedDarkness(instanceOrigin) : float(0);
    return varying(vec4(region, open, dark)).setInterpolation(FLAT);
  })();
  // A value constant over an instance survives interpolation, so the home texel rides beside the seed.
  const smooth = Fn((builder) => {
    const seed = isInstanced(builder) ? fract(buildingOf(instanceOrigin).add(dot(normalGeometry.xz, vec2(...SEED_NORMAL_WEIGHTS)))) : float(0);
    return varying(vec2(seed, extras.dark ? homeOf(instanceOrigin) : float(0)));
  })();
  return { flat, smooth };
}

/** Whether a listed building's windows are seen through (0 to 1), read once per instance in the vertex stage: the Fn keeps its loop in the stage that builds it. */
function listedOpenness(point: Node<"vec2">): Node<"float"> {
  return asNode(
    Fn(() => {
      const open = float(0).toVar();
      Loop(FACADE_OPEN_MAX, ({ i }) => {
        const slot = asNode(openAt.element(i), "vec3");
        open.assign(max(open, float(1).sub(step(FACADE_LOOK.openRadius, distance(point, slot.xy))).mul(slot.z)));
      });
      return open;
    })(),
    "float",
  );
}

/** Whether the building is on the list of shut shops (0 or 1). */
function listedDarkness(point: Node<"vec2">): Node<"float"> {
  return asNode(
    Fn(() => {
      const dark = float(0).toVar();
      Loop(FACADE_DARK_MAX, ({ i }) => {
        dark.assign(max(dark, float(1).sub(step(FACADE_LOOK.openRadius, distance(point, asNode(darkAt.element(i), "vec2"))))));
      });
      return dark;
    })(),
    "float",
  );
}

/** The home texel of the building at `point`: 0 where it has none. */
function homeOf(point: Node<"vec2">): Node<"float"> {
  const cell = floor(point.sub(homeFrame.xy).mul(1 / HOME_CELL_METRES));
  const inside = cell.x.greaterThanEqual(0).and(cell.y.greaterThanEqual(0)).and(cell.x.lessThan(homeFrame.z)).and(cell.y.lessThan(homeFrame.w));
  const texel = followFrame(homeMap.load(ivec2(cell)), () => FACADE_HOMES.value);
  return select(inside, texel.r, float(0));
}

/** The light of the TV that is on in the building at `point`, whose texel is `home`: 0 for none (`facadeHomesTvGlsl`). */
function tvOf(point: Node<"vec2">, home: Node<"float">): Node<"vec3"> {
  const cell = floor(point.sub(homeFrame.xy).mul(1 / HOME_CELL_METRES));
  const texel = followFrame(homeMap.load(ivec2(cell.add(vec2(0, homeFrame.w)))), () => FACADE_HOMES.value);
  return select(home.greaterThan(0), screenGlowOf(texel.r.mul(255)), vec3(0));
}

/** The share of windows lit at full night that the fragment uses: a home's own, or `fixed` where the texel is empty. */
const shareOf = (home: Node<"float">, fixed: number): Node<"float"> => select(home.lessThan(NO_HOME_BELOW), float(fixed), mod(floor(home.mul(255).add(0.5)), NO_POWER).sub(1).div(SHARE_STEPS));

/** 1 for a building with power, 0 for one without. */
const powerOf = (home: Node<"float">): Node<"float"> => step(home.mul(255), NO_POWER - 0.5);

/** A screen-door dither of an open window: whether this fragment is cut, `amount` of the way open. */
function cuts(amount: Node<"float">): Node<"bool"> {
  const noise = fract(float(FADE_NOISE.scale).mul(fract(dot(floor(screenCoordinate.xy), vec2(...FADE_NOISE.weights)))));
  return noise.lessThan(amount.mul(mix(float(FACADE_LOOK.openCut), float(1), facadeGlow)));
}

/** A style's maps, tiled in metres: a slab (a layer under 2.5 with the slab flag) is laid again in its own metres by the instance's scale. */
function metresUv(bays: Node<"float">): Node<"vec2"> {
  return asNode(
    Fn((builder) => {
      const plain = uv(0);
      if (!isInstanced(builder) || !builder.geometry.hasAttribute(SURFACE_REGION_ATTRIBUTE)) return varying(plain);
      const own = attribute(SURFACE_REGION_ATTRIBUTE, "vec3");
      const scale = instanceScale();
      const along = select(abs(normalGeometry.z).greaterThan(0.5), scale.x, scale.z);
      const wallY = select(abs(own.x.sub(1)).lessThan(0.5), step(0.5, plain.y).mul(max(float(1), floor(plain.y.mul(scale.y).add(0.5)))), plain.y);
      const wall = vec2(plain.x.mul(max(float(1), floor(along.mul(bays).add(0.5)).div(bays))), wallY);
      const metres = select(own.x.lessThan(0), plain.mul(scale.xz), wall);
      return varying(select(own.z.greaterThan(0.5).and(own.x.lessThan(SLAB_LAYER_BELOW)), metres, plain));
    })(),
    "vec2",
  );
}

/**
 * Parallax through the height strip: the uv shift per metre of depth along the view ray comes from the surface's own screen derivatives, the ray steps through the strip and the last two steps are blended.
 * Derivatives are taken outside the branch, the reads inside it carry them (explicit gradients).
 */
function parallaxShift(at: Node<"vec2">, layer: Node<"int">, reach: Node<"float">, height: LayeredRead): Node<"vec2"> {
  return asNode(
    Fn(() => {
      const dx = dFdx(at).toVar();
      const dy = dFdy(at).toVar();
      const surface = normalViewGeometry;
      const dPdx = dFdx(positionView).toVar();
      const dPdy = dFdy(positionView).toVar();
      const perpY = cross(dPdy, surface);
      const perpX = cross(surface, dPdx);
      const area = dot(dPdx, perpY).toVar();
      const eye = normalize(positionView.negate());
      const facing = max(dot(eye, surface), FACADE_LOOK.minFacing);
      const gradU = perpY.mul(dx.x).add(perpX.mul(dy.x)).div(area);
      const gradV = perpY.mul(dx.y).add(perpX.mul(dy.y)).div(area);
      const stride = vec2(dot(gradU, eye), dot(gradV, eye)).negate().div(facing).mul(reach.div(FACADE_LOOK.steps)).toVar();
      const shift = vec2(0).toVar();
      If(reach.greaterThan(0).and(layer.greaterThanEqual(0)).and(abs(area).greaterThanEqual(1e-12)), () => {
        const cursor = at.toVar();
        const rayDepth = float(0).toVar();
        const depth = float(1).sub(height(at, layer, [dx, dy]).r).toVar();
        const lastDepth = depth.toVar();
        const lastRay = float(0).toVar();
        Loop(FACADE_LOOK.steps, () => {
          If(rayDepth.greaterThanEqual(depth), () => {
            Break();
          });
          lastDepth.assign(depth);
          lastRay.assign(rayDepth);
          cursor.addAssign(stride);
          depth.assign(float(1).sub(height(cursor, layer, [dx, dy]).r));
          rayDepth.addAssign(1 / FACADE_LOOK.steps);
        });
        const after = depth.sub(rayDepth);
        const before = lastDepth.sub(lastRay);
        const back = clamp(after.div(min(after.sub(before), -1e-5)), 0, 1);
        shift.assign(cursor.sub(stride.mul(back)).sub(at));
      });
      return shift;
    })(),
    "vec2",
  );
}

/** What a facade material's graph reads of the material being drawn, each as a uniform three updates per draw. */
function drawnNumbers(info: FacadeSource) {
  const of = (read: (source: FacadeSource) => number) => (material: THREE.Material) => {
    const source = FACADE_SOURCES.get(material);
    return source === undefined ? undefined : read(source);
  };
  return {
    bays: followDraw(uniform(info.bays), of((s) => s.bays)),
    reach: followDraw(uniform(info.own.depth.value), of((s) => s.own.depth.value)),
    roughnessMix: followDraw(uniform(info.own.roughnessMix.value), of((s) => s.own.roughnessMix.value)),
    scale: followDraw(uniform(info.normalScale.x), of((s) => s.normalScale.x)),
    edges: followDraw(uniform(info.edges), (material) => FACADE_SOURCES.get(material)?.edges),
  };
}

/** The strips of a style and the roofs', each read from the material being drawn. */
function drawnStrips(info: FacadeSource) {
  const of = (read: (source: FacadeSource) => THREE.Texture) => (material: THREE.Material) => {
    const source = FACADE_SOURCES.get(material);
    return source === undefined ? undefined : read(source);
  };
  return {
    albedo: layered(info.own.albedo.value, of((s) => s.own.albedo.value)),
    normal: layered(info.own.normal.value, of((s) => s.own.normal.value)),
    glow: layered(info.own.glow.value, of((s) => s.own.glow.value)),
    height: layered(info.own.height.value, of((s) => s.own.height.value)),
    roughness: layered(info.own.roughness.value, of((s) => s.own.roughness.value)),
    roofAlbedo: layered(info.roofs.albedo.value, of((s) => s.roofs.albedo.value)),
    roofNormal: layered(info.roofs.normal.value, of((s) => s.roofs.normal.value)),
  };
}

/** The covering a building's roof takes: where its seed falls among the style's cumulative roof weights. */
function roofKind(edges: Node<"vec4">, seed: Node<"float">): Node<"int"> {
  const pick = fract(seed.mul(ROOF_PICK[0]).add(ROOF_PICK[1]));
  return int(step(edges.x, pick).add(step(edges.y, pick)).add(step(edges.z, pick)).add(step(edges.w, pick)));
}

/**
 * A facade style's graph: the layered colour, normal and glow read by the face's layer on the metres uv (with parallax on the relief tier), the roof covering, the windows' cut and glow, and the parapet lift.
 * Maps three would bind for the stock shader are dropped: this graph reads the strips itself.
 */
function facadeNodes(node: NodeMaterial, source: THREE.Material): void {
  const info = FACADE_SOURCES.get(source);
  if (info === undefined || !(node instanceof MeshStandardNodeMaterial)) return;
  const { extras } = info;
  const numbers = drawnNumbers(info);
  const strips = drawnStrips(info);
  const metres = metresUv(numbers.bays);
  const rows = faceRows(extras);
  const layer = int(rows.flat.x.add(LAYER_ROUNDING));
  const onRoof = rows.flat.x.lessThan(0);
  const kind = roofKind(numbers.edges, rows.smooth.x);
  node.map = null;
  node.emissiveMap = null;
  node.positionNode = extras.roomsAbove ? openedPosition : liftedPosition;
  if (source instanceof THREE.MeshStandardMaterial && source.normalMap !== null) {
    node.normalMap = null;
    const shifted = extras.height ? metres.add(parallaxShift(metres, layer, numbers.reach, strips.height)) : metres;
    const gradient = extras.height ? ([dFdx(metres), dFdy(metres)] as const) : undefined;
    // Both strips are read for every fragment and weighed: a branch around a texture read leaves its mip level undefined where a quad straddles it.
    const texel = mix(strips.normal(shifted, layer, gradient), strips.roofNormal(metres, kind), float(1).sub(step(0, rows.flat.x)));
    layMapNormal(node, mapNormal(texel, numbers.scale.mul(rows.flat.y), metres, normalView));
  }
  layMapColour(node, () => {
    const shift = extras.height ? parallaxShift(metres, layer, numbers.reach, strips.height).toVar() : vec2(0);
    const read = (strip: LayeredRead) => (extras.height ? strip(metres.add(shift), layer, [dFdx(metres), dFdy(metres)]) : strip(metres, layer)).toVar();
    const albedo = read(strips.albedo);
    const glow = read(strips.glow);
    const roofTexel = strips.roofAlbedo(metres, kind).toVar();
    const alpha = select(onRoof, float(1), albedo.a);
    diffuseColor.rgb.mulAssign(select(onRoof, vec3(1), albedo.rgb));
    const open = extras.open ? rows.flat.z : float(0);
    if (extras.open) {
      alpha.lessThan(FACADE_LOOK.doorwayBelow).discard();
      const inWindowBand = extras.roomsAbove ? float(1) : step(LAYER.ground, rows.flat.x);
      alpha.lessThan(FACADE_LOOK.windowBelow).and(open.greaterThan(0)).and(inWindowBand.greaterThan(0.5)).and(glow.r.greaterThan(FACADE_LOOK.paneAbove)).and(cuts(open)).discard();
    }
    If(onRoof, () => {
      diffuseColor.rgb.assign(roofTexel.rgb.mul(float(ROOF_TINT[0]).add(fract(rows.smooth.x.mul(ROOF_TINT[2])).mul(ROOF_TINT[1]))));
    });
    if (extras.roughness) node.roughnessNode = mix(asNode(node.roughnessNode ?? materialRoughness, "float"), read(strips.roughness).g, numbers.roughnessMix.mul(step(0, rows.flat.x)));
    node.emissiveNode = windowLight(extras, glow, rows, metres, albedo.rgb);
  });
}

/**
 * The windows' glow: the glow strip's red is the window, its green which window of the bay, lit once the shared glow passes its room's threshold (shifted by the building's seed), by what is behind it; a neon style's blue is a sign lit in its own albedo's colour from dusk where the building has power.
 * Dark shops and open (seen-through) buildings hold their ground-floor windows back.
 */
function windowLight(extras: FacadeSource["extras"], glow: Node<"vec4">, rows: FaceRows, metres: Node<"vec2">, painted: Node<"vec3">): Node<"vec3"> {
  const layerOfFace = rows.flat.x;
  const ground = float(LAYER.ground);
  const onGround = step(ground, layerOfFace).mul(step(layerOfFace, ground));
  const shop = extras.shopfront ? onGround : float(0);
  const lit = extras.dark ? shareOf(rows.smooth.y, FACADE_LOOK.litShare) : float(FACADE_LOOK.litShare);
  const share = extras.shopfront ? mix(lit, float(1), shop) : lit;
  const storey = (extras.open ? windowStorey() : metres.y.sub(layerOfFace)).toVar();
  const room = fract(dot(vec3(floor(storey), floor(metres.x), floor(glow.g.mul(2.99))), vec3(...WINDOW_ROOM.steps)).add(rows.smooth.x)).toVar();
  const on = step(room, facadeGlow.mul(share)).mul(extras.dark ? step(NO_SHARE, share) : float(1));
  let factor = smoothstep(0.3, 0.7, glow.r).mul(on).mul(step(0, layerOfFace));
  if (extras.shopfront) factor = factor.mul(float(1).add(shop.mul(FACADE_LOOK.shopGain - 1)));
  if (extras.dark) factor = factor.mul(float(1).sub(rows.flat.w.mul(onGround)));
  if (extras.open) factor = factor.mul(float(1).sub(rows.flat.z.mul(extras.roomsAbove ? float(1) : step(ground, layerOfFace))));
  const behind = windowRoom(room, fract(storey));
  const panes = float(1).sub(smoothstep(...WINDOW_ROOM.bars, select(layerOfFace.lessThan(0), float(1), luminance(painted))));
  const lit3 = materialEmissive.mul(extras.shopfront ? mix(behind, vec3(1), shop) : behind).mul(panes).mul(factor);
  if (!extras.neon) return lit3;
  const sign = diffuseColor.rgb.div(max(max(diffuseColor.r, diffuseColor.g), max(diffuseColor.b, 0.05)));
  return lit3.add(sign.mul(smoothstep(0.1, 0.6, glow.b).mul(smoothstep(0, 0.4, facadeGlow)).mul(extras.dark ? powerOf(rows.smooth.y) : float(1)).mul(FACADE_LOOK.neon).mul(step(0, layerOfFace))));
}

/** `windowStorey` of the GLSL at this fragment. */
const windowStorey = (): Node<"float"> => cameraWorldMatrix.mul(vec4(positionView, 1)).y.sub(WINDOW_ROOM.ground).div(WINDOW_ROOM.storey);

/** `windowRoom` of the GLSL. */
function windowRoom(room: Node<"float">, up: Node<"float">): Node<"vec3"> {
  const [amber, white, screen] = [vec3(...WINDOW_ROOM.lamps[0]), vec3(...WINDOW_ROOM.lamps[1]), vec3(...WINDOW_ROOM.lamps[2])];
  const pick = fract(room.mul(57.31));
  const lamp = select(pick.lessThan(WINDOW_ROOM.lampsTo[0]), amber, select(pick.lessThan(WINDOW_ROOM.lampsTo[1]), white, screen));
  const edge = mix(float(WINDOW_ROOM.blind[0]), float(WINDOW_ROOM.blind[1]), fract(room.mul(23.17)));
  const covered = smoothstep(edge, edge.add(WINDOW_ROOM.blindSoft), up);
  const strength = mix(float(WINDOW_ROOM.strength[0]), float(WINDOW_ROOM.strength[1]), fract(room.mul(91.7)));
  return lamp.mul(strength).mul(mix(mix(float(WINDOW_ROOM.low), float(1), up), float(WINDOW_ROOM.blindShare), covered));
}

function depthNodes(node: NodeMaterial): void {
  node.positionNode = liftedPosition;
}

/** The rowhomes' kit: the instance's colour weighted by each vertex's tint share, the glass of a built-through house cut, and its windows lit by the shared glow past the house's seed. */
function kitNodes(node: NodeMaterial, source: THREE.Material): void {
  if (!(node instanceof MeshStandardNodeMaterial)) return;
  const tint = Fn((builder) => (builder.object instanceof THREE.InstancedMesh && builder.object.instanceColor !== null ? mix(vec3(1), instanceColor, geometryFloat(TINT_ATTRIBUTE)) : vec3(1)))();
  const house = Fn((builder) => (isInstanced(builder) ? instanceOrigin.sub(normalize(instanceMatrix().mul(vec4(0, 0, 1, 0)).xz).mul(KIT_LOOK.houseBack)) : vec2(0)))();
  const kitSeed = Fn((builder) => (isInstanced(builder) ? varying(fract(dot(instanceOrigin, vec2(...KIT_LOOK.seedHash)))) : float(0)))();
  const open = varying(listedOpenness(house)).setInterpolation(FLAT);
  node.setupDiffuseColor = () => {
    diffuseColor.assign(materialColor.mul(vertexColor()).mul(vec4(tint, 1)));
    diffuseColor.a.assign(diffuseColor.a.mul(materialOpacity));
    open.greaterThan(0).and(diffuseColor.a.lessThan(GLASS_ALPHA_BELOW)).and(cuts(open)).discard();
    if (!source.transparent) diffuseColor.a.assign(1);
  };
  const home = homeOf(house).toVar();
  const share = shareOf(varying(home).setInterpolation(FLAT), KIT_LOOK.litShare);
  const ramp = smoothstep(kitSeed.mul(KIT_RAMP.seed), kitSeed.mul(KIT_RAMP.seed).add(KIT_RAMP.span), facadeGlow);
  const storey = windowStorey().toVar();
  const room = fract(kitSeed.mul(KIT_RAMP.hash).add(floor(storey).mul(WINDOW_ROOM.steps[0]))).toVar();
  const tv = varying(tvOf(house, home)).setInterpolation(FLAT);
  const byLamps = materialEmissive.mul(windowRoom(room, fract(storey))).mul(ramp.mul(step(room, share)).mul(step(NO_SHARE, share)));
  // Not by `select`: the pane's picture read in a branch loses its bars.
  const isBefore = float(tv.g.greaterThan(0).and(floor(storey).equal(0)));
  node.emissiveNode = mix(byLamps, tv.mul(luminance(materialEmissive)).mul(KIT_LOOK.tvWindow).mul(facadeGlow), isBefore);
}

/** Gives the facade, kit, scenery asset, interior and feed sign patches their node graphs; called when the WebGPU path boots. */
export function provideFacadeNodes(): void {
  FACADE_NODE_PATCH.provide(facadeNodes);
  FACADE_DEPTH_NODE_PATCH.provide(depthNodes);
  FACADE_SHADOW.provide(() => liftedPosition);
  KIT_NODE_PATCH.provide(kitNodes);
  provideSceneryAssetNodes();
  provideInteriorNodes();
  provideSignNodes();
}
