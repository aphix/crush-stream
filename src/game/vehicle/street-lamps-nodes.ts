import { cameraViewMatrix, cameraWorldMatrix, clamp, dot, float, floor, If, int, ivec2, max, positionView, texture, uniform, vec2, vec3, vec4 } from "three/tsl";
import { AnalyticLightNode, type LightsNode, type Node, type NodeBuilder } from "three/webgpu";
import { once } from "../kernel/scalar.ts";
import { asNode, isLightingBuilder } from "./car-look-stack.ts";
import { STREET_LAMP, STREET_LAMP_GRID, STREET_LAMP_GROUND, StreetLampLight } from "./street-lamps.ts";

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
      const head = grid.load(ivec2(clamp(square, vec2(0), last))).toVar();
      If(head.w.greaterThan(0), () => {
        const middle = ground.xy.add(square.add(0.5).div(ground.z));
        const away = vec3(middle.x, 0, middle.y).add(head.xyz).sub(spot).div(head.w).toVar();
        const far = dot(away, away).toVar();
        const fades = max(0, float(1).sub(far.div(STREET_LAMP.reach ** 2)));
        const lightColor = vec3(...STREET_LAMP.colour).mul(ground.w.mul(STREET_LAMP.candela).mul(fades).mul(fades).div(far.add(STREET_LAMP.soft))).toVar();
        const lightDirection = cameraViewMatrix.mul(vec4(away, 0)).xyz.normalize().toVar();
        builder.lightsNode.setupDirectLight(builder, this, { lightDirection, lightColor });
        builder.context.irradiance.addAssign(lightColor.mul(STREET_LAMP.bounce));
      });
    });
    return undefined;
  }
}

/** Gives `StreetLampLight` its node; called when the WebGPU path boots. */
export function provideStreetLampNodes(): void {
  Reflect.set(StreetLampLight.prototype, "_lightNode", StreetLampLightNode);
}
