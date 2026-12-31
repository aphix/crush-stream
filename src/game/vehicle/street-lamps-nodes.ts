import { cameraViewMatrix, cameraWorldMatrix, clamp, dot, float, floor, If, int, ivec2, max, mod, normalView, normalize, positionView, select, texture, uniform, vec2, vec3, vec4 } from "three/tsl";
import { AnalyticLightNode, type LightsNode, type Node, type NodeBuilder } from "three/webgpu";
import { once } from "../kernel/scalar.ts";
import { asNode, isLightingBuilder } from "./car-look-stack.ts";
import { LAMP_CODE, LAMP_TURNED, STREET_LAMP, STREET_LAMP_GRID, STREET_LAMP_GROUND, StreetLampLight } from "./street-lamps.ts";

const shared = once(() => {
  const grid = texture(STREET_LAMP_GRID.value);
  grid.onFrameUpdate(() => {
    grid.value = STREET_LAMP_GRID.value;
  });
  return { grid, ground: uniform(STREET_LAMP_GROUND.value) };
});

/** What three hands a light's node as it lights a material. */
type LampBuilder = NodeBuilder & { lightsNode: LightsNode; context: { irradiance: Node<"vec3"> } };
const lightsMaterial = (builder: NodeBuilder): builder is LampBuilder => isLightingBuilder(builder) && "irradiance" in builder.context && "lightsNode" in builder && builder.lightsNode !== null;

/** `streetLampFrom` of the GLSL; a lamp that is none has a size of 0, which is kept out of the division. */
function lampFrom(code: Node<"vec2">, middle: Node<"vec2">, spot: Node<"vec3">, perMetre: Node<"float">): Node<"vec4"> {
  const { offsets, noOffset, heights, lowest, sizes, size: sizeSteps } = LAMP_CODE;
  const isThere = code.y.greaterThan(0);
  const size = select(isThere, mod(code.y, sizes).div(sizeSteps), float(1));
  const height = floor(code.y.div(sizes)).div(heights).sub(lowest);
  const offset = vec2(floor(code.x.div(offsets)), mod(code.x, offsets)).sub(noOffset).mul(float(2).div(perMetre).add(STREET_LAMP.reach)).div(noOffset - 1).toVar();
  const away = vec3(middle.x, height, middle.y).sub(spot).div(size).add(vec3(offset.x, 0, offset.y)).toVar();
  const far = dot(away, away).toVar();
  const fades = max(0, float(1).sub(far.div(STREET_LAMP.reach ** 2)));
  return vec4(away, select(isThere, fades.mul(fades).div(far.add(STREET_LAMP.soft)), float(0)));
}

/** `LAMP_LIGHT` of the GLSL. */
class StreetLampLightNode extends AnalyticLightNode<StreetLampLight> {
  override setup(builder: NodeBuilder): undefined {
    if (!lightsMaterial(builder)) throw new Error("a street lamp lights a material with no lights");
    const { grid, ground } = shared();
    // Its light is worked out in a branch, but nothing three shares between lights first is: the sun, an older light, has made that outside it.
    If(ground.w.greaterThan(0), () => {
      const spot = cameraWorldMatrix.mul(vec4(positionView, 1)).xyz.toVar();
      const square = floor(spot.xz.sub(ground.xy).mul(ground.z)).toVar();
      const last = vec2(asNode(grid.size(int(0)), "vec2")).sub(1);
      const codes = grid.load(ivec2(clamp(square, vec2(0), last))).toVar();
      If(codes.y.greaterThan(0), () => {
        const middle = ground.xy.add(square.add(0.5).div(ground.z)).toVar();
        const one = lampFrom(codes.xy, middle, spot, ground.z).toVar();
        const other = lampFrom(codes.zw, middle, spot, ground.z).toVar();
        const facing = cameraWorldMatrix.mul(vec4(normalView, 0)).xyz.toVar();
        const gives = (lamp: Node<"vec4">) => lamp.w.mul(max(0, dot(facing, normalize(lamp.xyz))).add(LAMP_TURNED));
        const away = select(gives(one).greaterThanEqual(gives(other)), one, other).toVar();
        const colour = vec3(...STREET_LAMP.colour).mul(ground.w.mul(STREET_LAMP.candela)).toVar();
        const lightColor = colour.mul(away.w).toVar();
        const lightDirection = cameraViewMatrix.mul(vec4(away.xyz, 0)).xyz.normalize().toVar();
        builder.lightsNode.setupDirectLight(builder, this, { lightDirection, lightColor });
        builder.context.irradiance.addAssign(colour.mul(max(one.w, other.w)).mul(STREET_LAMP.bounce));
      });
    });
    return undefined;
  }
}

/** Gives `StreetLampLight` its node; called when the WebGPU path boots. */
export function provideStreetLampNodes(): void {
  Reflect.set(StreetLampLight.prototype, "_lightNode", StreetLampLightNode);
}
