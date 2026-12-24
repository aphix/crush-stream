import * as THREE from "three";
import { cubeTexture, float, Fn, If, materialEnvIntensity, max, min, positionWorld, smoothstep, uniform, vec4 } from "three/tsl";
import { CubeRenderTarget, PMREMNode, type Node, type NodeBuilder } from "three/webgpu";

/** Edge (px) of a face of the street's cube: a panel mirrors a wide part of the street, so more is not seen. */
const EDGE = 256;
/** Mip levels a full roughness climbs. */
const ROUGH_LEVELS = 6;
/** The street's walls stand about this far (m) from a car: a mirrored ray is followed that far, or to the road, so what it shows slides as the car moves and not only when the cube is drawn again. */
const WALL_REACH = 14;
/** The cube is drawn from this far (m) over the road under its car. */
export const EYE_HEIGHT = 0.9;
/** A car this far (m) from the cube's middle begins to lose the street, and mirrors the sky alone from the second. */
const FADE = [25, 45] as const;

/** What three hands an environment node: how to ask it for a direction and a roughness. */
type Asked = { getUV(node: Node, builder: NodeBuilder): Node<"vec3">; getTextureLevel(node: Node): Node<"float"> & { isConstNode?: boolean; node?: { isConstNode?: boolean } } };

/** A cube of its own texture `version`: three binds a draw's texture anew when the version is not the one it last bound, whichever texture that was of. */
function streetCube(version: number): CubeRenderTarget {
  const cube = new CubeRenderTarget(EDGE, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
  cube.texture.version = version;
  return cube;
}

/**
 * What paint, chrome and glass mirror on WebGPU: the course round the watched car (drawn by `StreetMirror`) where the cube holds something, the scene's sky where it does not.
 * With `amount` 0 the cube is not read.
 */
class StreetNode extends PMREMNode {
  /** Two cubes in turn: one is mirrored while the other's faces are drawn. */
  readonly targets = [streetCube(1), streetCube(2)] as const;
  private readonly shown = cubeTexture(this.targets[0].texture);
  /** Where the cube shown was drawn from. */
  readonly eye = uniform(new THREE.Vector3());
  readonly amount = uniform(0);

  /** Mirrors `target`, whose six faces were drawn from `eye`. */
  show(target: CubeRenderTarget, eye: THREE.Vector3): void {
    this.shown.value = target.texture;
    this.eye.value.copy(eye);
    this.amount.value = 1;
  }

  override setup(builder: NodeBuilder): Node {
    const sky = super.setup(builder) as unknown as Node<"vec3">;
    const asked = builder.context as Asked;
    const level = asked.getTextureLevel(this);
    // The diffuse light asks with a constant roughness: it stays the sky's.
    if (level.isConstNode === true || level.node?.isConstNode === true) return sky;
    const direction = asked.getUV(this, builder);
    const from = positionWorld.sub(this.eye);
    const toRoad = max(from.y.add(EYE_HEIGHT), 0.05).div(max(direction.y.negate(), 1e-3));
    const seen = from.add(direction.mul(min(toRoad, WALL_REACH)));
    const lod = level.mul(float(1.7).sub(level.mul(0.7))).mul(ROUGH_LEVELS);
    const street = Fn(() => {
      const read = vec4(0).toVar();
      If(this.amount.greaterThan(0), () => {
        read.assign(this.shown.sample(seen).level(lod));
      });
      return read;
    })();
    const near = float(1).sub(smoothstep(FADE[0], FADE[1], from.length())).mul(this.amount);
    // The street is as bright as it is drawn; the environment's strength is the sky's alone.
    return sky.mul(float(1).sub(street.a.mul(near))).add(street.rgb.mul(near).div(max(materialEnvIntensity, 1e-3)));
  }
}

export const STREET_NODE = new StreetNode(new THREE.CubeTexture());
