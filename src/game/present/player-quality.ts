import * as THREE from "three";
import type { CarDetail } from "./car-detail.ts";
import { DetailGovernor } from "./detail-governor.ts";
import { ScaleGovernor } from "./scale-governor.ts";
import type { WorldStage } from "./engine-world.ts";

/** The player's Draw distance: how far the view reaches against the scene's own far plane and fog. Auto is the scene as authored. */
export const DRAW_DISTANCES = ["auto", "far", "max"] as const;
export type DrawDistance = (typeof DRAW_DISTANCES)[number];
/** The far plane, the fog's reach (its density divided) and the car detail's cut distances, times this. */
const DRAW_REACH: Record<DrawDistance, number> = { auto: 1, far: 1.5, max: 2 };

/** The player's Scale: rendered pixels per CSS pixel per side, or Auto. */
export const RENDER_SCALES = ["auto", "0.25", "0.33", "0.5", "0.75", "1", "1.5", "2"] as const;
export type RenderScale = (typeof RENDER_SCALES)[number];
/** Scale 1: native, no upscaler. Under it WebGPU draws the scene small and upscales it to a canvas of this ratio. */
const NATIVE_SCALE = 1;
/** The share of its scale the picture is drawn at while time runs fast. */
const HURRIED_SCALE = 0.6;
/** On WebGPU Auto's scale runs from the screen's own ratio (at most the top) down to the floor, each rung this many times the one below it per side (about 17 % of the pixels). */
const AUTO_TOP = 1.5;
const AUTO_FLOOR = 0.25;
const AUTO_STEP = 1.08;
/** Auto's rungs on WebGL, which has no upscaler and never goes under native; fill cost goes with the ratio squared, so 1.5 → 1 shades 0.44 of the pixels. */
const WEBGL_RUNGS = [AUTO_TOP, 1.25, NATIVE_SCALE] as const;

/** The player's Shadows: the sun's map and the box it covers round what the picture is about. */
export const SHADOW_QUALITIES = ["auto", "high", "max"] as const;
export type ShadowQuality = (typeof SHADOW_QUALITIES)[number];

/** A sun shadow level: the map's edge (texels), the box's half width (m), and how far (m) past the box's centre the shadow camera reaches beyond the sun. */
export interface ShadowLevel {
  readonly map: number;
  readonly half: number;
  readonly reach: number;
}
/** Texels of 4.7 cm (Auto), 3.5 cm (High), 2.3 cm (Max); the reach grows with the box so its far edge still casts under a low sun. */
export const SHADOW_LEVELS: Record<ShadowQuality | "phone", ShadowLevel> = {
  /** Auto on a phone: a smaller map and box, since a phone fills fewer pixels. */
  phone: { map: 512, half: 18, reach: 28 },
  auto: { map: 1024, half: 24, reach: 34 },
  high: { map: 2048, half: 36, reach: 46 },
  max: { map: 4096, half: 48, reach: 58 },
};

/** The three knobs' values at once: what the bench puts back after an arm. */
export interface QualityPicks {
  draw: DrawDistance;
  scale: RenderScale;
  shadow: ShadowQuality;
}

type QualityKnob = keyof QualityPicks;
/** The knobs by name, in menu order. */
const KNOB = { draw: "draw", scale: "scale", shadow: "shadow" } as const satisfies Record<QualityKnob, QualityKnob>;
const KNOBS: readonly QualityKnob[] = Object.values(KNOB);

/** The member of `values` that `text` spells (a URL arm, a saved value), or null. */
export function knobValue<T extends string>(values: readonly T[], text: string | null): T | null {
  return values.find((v) => v === text) ?? null;
}

/** Auto's scales on a device of pixel ratio `deviceRatio`, top first: its own (no higher than `AUTO_TOP`), then each lower rung: `WEBGL_RUNGS`'s, or where an upscaler rebuilds the picture a fine ladder down to `AUTO_FLOOR`. */
export function autoScaleRungs(deviceRatio: number, upscales: boolean): number[] {
  const own = Math.min(deviceRatio, AUTO_TOP);
  if (!upscales) return [own, ...WEBGL_RUNGS.filter((rung) => rung < own)];
  const rungs: number[] = [];
  // A rung within half a step of the floor is left out: the governor counts on every rung buying a step's worth of fill, the last one too.
  for (let rung = own; rung > AUTO_FLOOR * Math.sqrt(AUTO_STEP); rung /= AUTO_STEP) rungs.push(Math.round(rung * 100) / 100);
  rungs.push(AUTO_FLOOR);
  return rungs;
}

/** The scene's view distance: its own far plane and fog density as authored (the sandbox's, a course's), drawn at the player's reach. */
export class ViewDistance {
  /** The authored far plane (m) and fog density of the scene in force. */
  far: number;
  density: number;
  private reach = 1;
  /** The fog density the weather adds. */
  private haze = 0;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly scene: THREE.Scene;

  constructor(camera: THREE.PerspectiveCamera, scene: THREE.Scene) {
    this.camera = camera;
    this.scene = scene;
    this.far = camera.far;
    this.density = scene.fog instanceof THREE.FogExp2 ? scene.fog.density : 0;
  }

  /** A scene's own far plane (m) and fog density (`scene.fog` is already its fog): drawn at the reach in force. */
  author(far: number, density: number): void {
    this.far = far;
    this.density = density;
    this.apply();
  }

  /** The weather's own fog over the scene's, as dense at every reach: how far one sees in fog is no setting. */
  setHaze(density: number): void {
    this.haze = density;
    this.fog();
  }

  setReach(reach: number): void {
    this.reach = reach;
    this.apply();
  }

  private apply(): void {
    this.camera.far = this.far * this.reach;
    this.camera.updateProjectionMatrix();
    this.fog();
  }

  private fog(): void {
    if (this.scene.fog instanceof THREE.FogExp2) this.scene.fog.density = this.density / this.reach + this.haze;
  }
}

/** What the quality knobs act on. */
interface QualityHost {
  renderer: Pick<THREE.WebGLRenderer, "getPixelRatio" | "setPixelRatio">;
  camera: THREE.PerspectiveCamera;
  scene: THREE.Scene;
  stage: Pick<WorldStage, "setShadowLevel">;
  detail: Pick<CarDetail, "setReach">;
  /** The post chain's targets follow the drawing buffer; on WebGPU `setRender` says how much of it the scene is drawn at and upscaled from, and `preparing` that the frames are not yet drawn so. */
  post: { setSize(): void; setRender(upscaled: boolean, fraction: number): void; readonly preparing: boolean; isWashed: boolean };
  /** The frame is drawn by WebGPU: a Scale under 1 (and Auto) goes through the upscaler; on WebGL it is the drawing buffer's own ratio. */
  upscales: boolean;
}

/**
 * The player's three quality knobs over Auto. Each takes effect at once and relinks nothing (a pixel ratio, a far plane, a fog
 * density, a shadow map's size); none turns the FX tier's Auto or a governor off.
 */
export class PlayerQuality {
  draw: DrawDistance = "auto";
  scale: RenderScale = "auto";
  shadow: ShadowQuality = "auto";
  readonly view: ViewDistance;
  /** Auto's scale rung (an index into `autoRungs`): on WebGL walked by how GPU-bound a match is, on WebGPU found by `ScaleGovernor`'s scan and held. */
  scaleGov: DetailGovernor | ScaleGovernor;
  private readonly autoRungs: number[];
  private isHurried = false;
  private current = NATIVE_SCALE;
  /** Knobs the page's URL set: a saved preference never overrides them, the player's pick does. */
  private readonly pinned = new Set<QualityKnob>();
  private readonly host: QualityHost;

  constructor(host: QualityHost, deviceRatio: number) {
    this.host = host;
    this.view = new ViewDistance(host.camera, host.scene);
    this.autoRungs = autoScaleRungs(deviceRatio, host.upscales);
    this.scaleGov = this.newScaleGov();
    this.applyScale();
  }

  /** The Scale in force: rendered pixels per CSS pixel per side (on WebGPU under 1, of the upscaler's input). */
  get pixelRatio(): number {
    return this.current;
  }

  /** The knobs the page's URL pinned, in menu order ("draw scale"; "" for none). */
  get pinnedKnobs(): string {
    return KNOBS.filter((k) => this.pinned.has(k)).join(" ");
  }

  /** The player's picks: in force at once, each clearing the page's pin on its knob. */
  setDraw(value: DrawDistance): void {
    this.pinned.delete(KNOB.draw);
    this.putDraw(value);
  }

  setScale(value: RenderScale): void {
    this.pinned.delete(KNOB.scale);
    this.putScale(value);
  }

  setShadow(value: ShadowQuality): void {
    this.pinned.delete(KNOB.shadow);
    this.putShadow(value);
  }

  /** The page's URL arms (null: absent or unknown): in force and pinned. */
  pinFromPage(draw: DrawDistance | null, scale: RenderScale | null, shadow: ShadowQuality | null): void {
    if (draw !== null) {
      this.putDraw(draw);
      this.pinned.add(KNOB.draw);
    }
    if (scale !== null) {
      this.putScale(scale);
      this.pinned.add(KNOB.scale);
    }
    if (shadow !== null) {
      this.putShadow(shadow);
      this.pinned.add(KNOB.shadow);
    }
  }

  /** This browser's saved knobs (stored text; anything else is Auto), on each knob the page's URL did not pin. */
  setSaved(draw: string, scale: string, shadow: string): void {
    if (!this.pinned.has(KNOB.draw)) this.putDraw(knobValue(DRAW_DISTANCES, draw) ?? "auto");
    if (!this.pinned.has(KNOB.scale)) this.putScale(knobValue(RENDER_SCALES, scale) ?? "auto");
    if (!this.pinned.has(KNOB.shadow)) this.putShadow(knobValue(SHADOW_QUALITIES, shadow) ?? "auto");
  }

  picks(): QualityPicks {
    return { draw: this.draw, scale: this.scale, shadow: this.shadow };
  }

  /** All three knobs at once, pins kept (the bench's arms and the run's own values after them). */
  restore(picks: QualityPicks): void {
    this.putDraw(picks.draw);
    this.putScale(picks.scale);
    this.putShadow(picks.shadow);
  }

  /** Auto's render scale starts over at its top rung (a bench step's fresh page); the picks stay. */
  restartAuto(): void {
    this.scaleGov = this.newScaleGov();
    this.applyScale();
  }

  /** One frame (`ScaleGovernor.frame`'s inputs), `tierAuto` while the FX tier is automatic: true when Auto moved the scale. On WebGL it moves with the tier's Auto alone; on WebGPU whatever the tier, as one picked by hand is when the GPU may need it. */
  govern(ms: number, workMs: number, renderMs: number, gpuMs: number, matching: boolean, tierAuto: boolean): boolean {
    if (this.scale !== "auto" || !(tierAuto || this.host.upscales)) return false;
    const { scaleGov } = this;
    // These frames are not drawn at the rung in force: they say nothing of what it costs.
    if (this.host.post.preparing) {
      scaleGov.restart();
      return false;
    }
    // The sim's lost time is not the render scale's to fix: the pacer's share is left out.
    const rung = scaleGov instanceof ScaleGovernor ? scaleGov.frame(ms, workMs, renderMs, gpuMs, matching) : scaleGov.frame(ms, 0, workMs, renderMs, gpuMs, matching);
    if (rung === null) return false;
    this.applyScale();
    return true;
  }

  private newScaleGov(): DetailGovernor | ScaleGovernor {
    const last = this.autoRungs.length - 1;
    return this.host.upscales ? new ScaleGovernor(last, AUTO_STEP ** 2) : new DetailGovernor(0, last, "gpu");
  }

  private putDraw(value: DrawDistance): void {
    this.draw = value;
    this.view.setReach(DRAW_REACH[value]);
    this.host.detail.setReach(DRAW_REACH[value]);
  }

  private putScale(value: RenderScale): void {
    this.scale = value;
    this.applyScale();
  }

  /** Time runs fast: the picture is drawn at `HURRIED_SCALE` of its scale, so that more of a frame is left for the city, and stretched over the canvas, a little soft. */
  setHurried(isHurried: boolean): void {
    if (isHurried === this.isHurried) return;
    this.isHurried = isHurried;
    this.applyScale();
  }

  private putShadow(value: ShadowQuality): void {
    this.shadow = value;
    this.host.stage.setShadowLevel(SHADOW_LEVELS[value]);
  }

  /**
   * On WebGL the Scale is the drawing buffer's pixel ratio. On WebGPU a Scale under 1 (Auto: under its top) draws the scene at the Scale and the upscaler rebuilds it to a canvas kept at
   * one ratio (1, or Auto's top): shrinking the canvas too would reduce the picture twice. Otherwise it draws natively at its own canvas ratio.
   */
  private applyScale(): void {
    const auto = this.scale === "auto";
    const top = this.autoRungs[0]!;
    const scale = auto ? this.autoRungs[this.scaleGov.level]! : Number(this.scale);
    this.current = scale;
    const upscaled = this.host.upscales && scale < (auto ? top : NATIVE_SCALE);
    const canvas = this.host.upscales && auto ? top : upscaled ? NATIVE_SCALE : scale;
    const renderer = this.host.renderer;
    const ratio = this.isHurried ? canvas * HURRIED_SCALE : canvas;
    this.host.post.isWashed = this.isHurried;
    if (renderer.getPixelRatio() !== ratio) {
      renderer.setPixelRatio(ratio);
      this.host.post.setSize();
    }
    this.host.post.setRender(upscaled, scale / canvas);
  }
}
