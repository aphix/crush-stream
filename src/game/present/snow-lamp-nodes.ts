import { abs, bool, dFdx, dFdy, diffuseColor, dot, float, max, min, mix, normalize, positionWorld, step, uv, vec2, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";
import { followNumber } from "../vehicle/material-class-nodes.ts";
import { SNOW_RELIEF } from "../vehicle/snow-relief.ts";
import { snowGlint, snowShade, snowSurface } from "../vehicle/snow-relief-nodes.ts";
import { snowTracksOf } from "./marks-nodes.ts";
import { SNOW_LAMP, SNOW_LAMP_NODE_PATCH, SNOW_LAMP_ON } from "./snow-lamp.ts";

/** The world's step from here to the picture's middle, by how its coordinates run over the ground: `snowGround * inverse(snowPicture) * (0.5 - uv)` of the GLSL. */
function towardMiddle(): Node<"vec2"> {
  const at = uv();
  const groundX = dFdx(positionWorld.xz);
  const groundY = dFdy(positionWorld.xz);
  const pictureX = dFdx(at);
  const pictureY = dFdy(at);
  const turns = pictureX.x.mul(pictureY.y).sub(pictureY.x.mul(pictureX.y)).toVar();
  const off = vec2(0.5).sub(at);
  const right = off.x.mul(pictureY.y).sub(off.y.mul(pictureY.x));
  const down = off.y.mul(pictureX.x).sub(off.x.mul(pictureX.y));
  // Weighed, not chosen: a screen step may sit in no branch a quad's lanes could split.
  const seen = step(1e-12, abs(turns));
  return groundX.mul(right).add(groundY.mul(down)).mul(seen).div(turns.add(float(1).sub(seen)));
}

/** Gives the light pools' material its node graph; called when the WebGPU path boots. */
export function provideSnowLampNodes(): void {
  SNOW_LAMP_NODE_PATCH.provide((node) => {
    const stockDiffuse = node.setupDiffuseColor.bind(node);
    node.setupDiffuseColor = (builder) => {
      stockDiffuse(builder);
      if (!SNOW_LAMP_ON.value) return;
      const lies = snowSurface(positionWorld, followNumber(MATERIAL_SNOW), bool(false), followNumber(MATERIAL_SNOW), followNumber(SNOW_RELIEF), snowTracksOf()).toVar();
      const middle = towardMiddle().toVar();
      const toward = normalize(vec3(middle.x, SNOW_LAMP.height, middle.y)).toVar();
      const lit = min(SNOW_LAMP.most, max(0, dot(normalize(vec3(lies.x.negate(), 1, lies.y.negate())), toward)).div(toward.y));
      diffuseColor.rgb.mulAssign(mix(float(1), lit.mul(mix(float(1), float(SNOW_LAMP.packed), lies.w)).mul(snowGlint.add(1)), lies.z).mul(snowShade));
    };
  });
}
