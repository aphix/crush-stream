import * as THREE from "three";
import { cubeTexture, float, Fn, If, materialEnvIntensity, max, min, positionWorld, smoothstep, uniform, vec4 } from "three/tsl";
import { CubeRenderTarget, PMREMNode, type Node, type NodeBuilder } from "three/webgpu";
import { followed } from "./car-look-stack.ts";
import { MATERIAL_WET } from "./material-class.ts";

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

function streetCube(): CubeRenderTarget {
  return new CubeRenderTarget(EDGE, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
}

/**
 * The course round the watched car, mirrored on WebGPU: paint, chrome and glass by `onCars`, the ground while it is wet by `onRoad`, each showing the street where the cube holds
 * something and the scene's sky where it does not. `StreetMirror` draws it. With `amount` 0 no cube is read.
 */
class Street {
  /** Two cubes in turn: one is mirrored while the other's faces are drawn. */
  readonly targets = [streetCube(), streetCube()] as const;
  readonly shown = cubeTexture(this.targets[0].texture);
  /** Where the cube shown was drawn from. */
  readonly eye = uniform(new THREE.Vector3());
  readonly amount = uniform(0);
  readonly onCars = new StreetNode(this, null);
  readonly onRoad = new StreetNode(this, MATERIAL_WET);

  /** Mirrors `target`, whose six faces were drawn from `eye`. */
  show(target: CubeRenderTarget, eye: THREE.Vector3): void {
    this.shown.value = target.texture;
    this.eye.value.copy(eye);
    this.amount.value = 1;
  }

  /** The sky beside the street. */
  setSky(environment: THREE.Texture): void {
    if (this.onCars.value === environment) return;
    this.onCars.value = environment;
    this.onRoad.value = environment;
  }
}

class StreetNode extends PMREMNode {
  private readonly street: Street;
  private readonly share: { value: number } | null;

  /** `share`: how much of the street this surface shows, read each frame; null: all of it. */
  constructor(street: Street, share: { value: number } | null) {
    super(new THREE.CubeTexture());
    this.street = street;
    this.share = share;
  }

  override setup(builder: NodeBuilder): Node {
    const sky = super.setup(builder) as unknown as Node<"vec3">;
    const asked = builder.context as Asked;
    const level = asked.getTextureLevel(this);
    // The diffuse light asks with a constant roughness: it stays the sky's.
    if (level.isConstNode === true || level.node?.isConstNode === true) return sky;
    const { shown, eye, amount } = this.street;
    const direction = asked.getUV(this, builder);
    const from = positionWorld.sub(eye);
    const toRoad = max(from.y.add(EYE_HEIGHT), 0.05).div(max(direction.y.negate(), 1e-3));
    const seen = from.add(direction.mul(min(toRoad, WALL_REACH)));
    const lod = level.mul(float(1.7).sub(level.mul(0.7))).mul(ROUGH_LEVELS);
    const share = this.share === null ? amount : amount.mul(followed(this.share));
    const near = float(1).sub(smoothstep(FADE[0], FADE[1], from.length())).mul(share).toVar();
    const street = Fn(() => {
      const read = vec4(0).toVar();
      If(near.greaterThan(0), () => {
        read.assign(shown.sample(seen).level(lod));
      });
      return read;
    })();
    // The street is as bright as it is drawn; the environment's strength is the sky's alone.
    return sky.mul(float(1).sub(street.a.mul(near))).add(street.rgb.mul(near).div(max(materialEnvIntensity, 1e-3)));
  }
}

export const STREET = new Street();
