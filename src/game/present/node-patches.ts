import { provideSurfaceNodes } from "../vehicle/material-class-nodes.ts";
import { provideStreetLampNodes } from "../vehicle/street-lamps-nodes.ts";
import { provideStandingSnowNodes } from "../vehicle/standing-snow-nodes.ts";
import { provideCardboardNodes } from "./cardboard-nodes.ts";
import { provideCarLookNodes } from "./car-look-nodes.ts";
import { provideDebrisNodes } from "./debris-nodes.ts";
import { provideFacadeNodes } from "./facade-nodes.ts";
import { provideFadeNodes } from "./fade-nodes.ts";
import { provideFigureNodes } from "./figure-nodes.ts";
import { provideGroundNodes } from "./ground-nodes.ts";
import { providePointQuads } from "./point-quad-nodes.ts";
import { provideRainNodes } from "./rain-nodes.ts";
import { provideSkyNodes } from "./sky-nodes.ts";
import { provideSmokeNodes } from "./smoke-nodes.ts";
import { provideSnowLampNodes } from "./snow-lamp-nodes.ts";
import { provideUltraNodes } from "./ultra/ultra-nodes.ts";

/** Gives every ported material patch its node graph and every set of points its quads: the WebGPU boot and every node row call this one list, so none is left out of either. */
export function provideNodePatches(): void {
  provideSurfaceNodes();
  provideStreetLampNodes();
  provideCardboardNodes();
  provideSkyNodes();
  provideGroundNodes();
  provideCarLookNodes();
  provideFacadeNodes();
  provideStandingSnowNodes();
  provideFigureNodes();
  provideFadeNodes();
  provideUltraNodes();
  provideRainNodes();
  provideSnowLampNodes();
  provideSmokeNodes();
  provideDebrisNodes();
  providePointQuads();
}
