import { cameraViewMatrix, cameraWorldMatrix, clearcoat, dFdx, dFdy, diffuseColor, dot, float, Fn, frontFacing, If, max, min, mix, normalize, normalViewGeometry, positionGeometry, positionView, select, smoothstep, vec2, vec3, vec4 } from "three/tsl";
import type { Node, NodeMaterial } from "three/webgpu";
import { type CarLook, carLookOf, followed, geometryFloat, geometryVec2, normalBeforeLayers, perturbedNormal } from "./car-look-stack.ts";
import { MATERIAL_SNOW } from "./material-class.ts";
import { latticeNoise, materialProperty } from "./node-parts.ts";
import { SNOW_LOOK, SNOW_TINT } from "./snow-relief.ts";
import { CARRIED_SNOW_ATTRIBUTE, PANE_METRES, STANDING_SNOW, STANDING_SNOW_NODE_PATCHES } from "./standing-snow.ts";

/** The node form of `standing-snow.ts`, function for function. */

const { up, cap, lumps, edge, high, dust, rim } = STANDING_SNOW;

/** `snowStanding` of the GLSL. */
function snowStanding(point: Node<"vec3">, level: Node<"float">): Node<"vec3"> {
  const lump = mix(latticeNoise(point.mul(lumps.broad)), latticeNoise(point.mul(lumps.fine)), lumps.fineShare).toVar();
  const lies = smoothstep(cap[0], cap[1], level).sub(lump.mul(lumps.take)).toVar();
  const film = min(1, level.div(dust.full)).mul(dust.most).mul(smoothstep(dust.from, dust.to, latticeNoise(point.mul(vec3(dust.across, dust.across, dust.along)))));
  return vec3(max(film, smoothstep(0, edge, lies)), max(0, lies).mul(high), float(1).sub(lump));
}

/** Where the snow stands: whether any can, one value a draw; how much, before the way it faces; the point that goes with the surface; the share of it that holds any. */
type Ground = { any: Node<"bool">; level: Node<"float">; point: Node<"vec3">; holds: (look: CarLook) => Node<"float"> };

const lying = (): Node<"float"> => followed(MATERIAL_SNOW);

/** How much the thing itself carries, by its material, or by each vertex of many cars' parts in one mesh. */
const carried = (byVertex: boolean): Node<"float"> => (byVertex ? geometryFloat(CARRIED_SNOW_ATTRIBUTE) : materialProperty("userData.standing.value", "float"));

const STANDS_ON = {
  paint: (byVertex: boolean): Ground => {
    const standing = carried(byVertex);
    return { any: standing.greaterThan(0), level: standing, point: positionGeometry, holds: (look) => look.shared.primer?.().holds ?? float(1) };
  },
  glass: (byVertex: boolean): Ground => {
    const standing = carried(byVertex);
    const edges = materialProperty("userData.standingRim.value", "float").mul(lying()).toVar();
    const metres = vec2(...PANE_METRES);
    const at = (byVertex ? positionGeometry.zx.div(metres) : geometryVec2("uv")).toVar();
    const lump = at.mul(metres);
    const within = smoothstep(0, 1, min(min(at.x, float(1).sub(at.x)).div(rim.wide), at.y.div(rim.foot)));
    return { any: max(standing, edges).greaterThan(0), level: max(select(frontFacing, standing, float(0)), edges.mul(rim.holds).mul(float(1).sub(within))), point: vec3(lump.x, 0, lump.y), holds: () => float(1) };
  },
  house: (): Ground => ({ any: lying().greaterThan(0), level: lying(), point: cameraWorldMatrix.mul(vec4(positionView, 1)).xyz, holds: () => float(1) }),
} as const satisfies Record<keyof typeof STANDING_SNOW_NODE_PATCHES, (byVertex: boolean) => Ground>;

/** `standingK` of the GLSL. */
function standingOf(look: CarLook, ground: () => Ground): Node<"vec3"> {
  return look.once("standing-snow", () => {
    const { any, level, point, holds } = ground();
    const held = holds(look);
    return Fn(() => {
      const lies = vec3(0).toVar();
      If(any, () => {
        const facing = smoothstep(up[0], up[1], dot(normalViewGeometry, normalize(cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz)));
        const deep = level.mul(facing).toVar();
        If(deep.greaterThan(0), () => {
          lies.assign(snowStanding(point, deep).mul(vec3(held, held, 1)));
        });
      });
      return lies;
    })().toVar();
  });
}

function standingNodes(node: NodeMaterial, ground: () => Ground): void {
  const look = carLookOf(node);
  const rank = look.beginPatch();
  const lies = () => standingOf(look, ground);
  look.add(look.lateColours, rank, (colour) => {
    diffuseColor.a.assign(mix(diffuseColor.a, float(1), lies().x));
    return mix(colour, mix(vec3(...SNOW_TINT.hollow), vec3(...SNOW_TINT.crest), smoothstep(SNOW_TINT.span[0], SNOW_TINT.span[1], lies().z)), lies().x);
  });
  look.add(look.roughnesses, rank, (value) => mix(value, float(SNOW_LOOK.roughness), lies().x));
  look.add(look.metalnesses, rank, (value) => value.mul(float(1).sub(lies().x)));
  look.add(look.normals, rank, (normal) => normalize(mix(normal, perturbedNormal(normalBeforeLayers(), vec2(dFdx(lies().y), dFdy(lies().y))), lies().x)));
  look.add(look.materials, rank, () => {
    if (look.coated) clearcoat.assign(clearcoat.mul(float(1).sub(lies().x)));
  });
  look.add(look.lightsEnds, rank, (builder) => {
    builder.context.reflectedLight.indirectSpecular.mulAssign(float(1).sub(lies().x.mul(SNOW_LOOK.dulls)));
  });
}

/** Gives standing snow its node graphs; called when the WebGPU path boots. */
export function provideStandingSnowNodes(): void {
  for (const on of ["paint", "glass", "house"] as const) STANDING_SNOW_NODE_PATCHES[on].provide((node, source) => standingNodes(node, () => STANDS_ON[on](source.userData.snowCarried === true)));
}
