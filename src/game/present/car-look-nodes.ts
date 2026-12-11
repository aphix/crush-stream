import { provideCarFinishNodes } from "../vehicle/car-finish-nodes.ts";
import { provideCarMaterialNodes } from "../vehicle/car-nodes.ts";
import { provideSeatNodes } from "../vehicle/seat-nodes.ts";
import { provideLampGlowNodes } from "./lamp-glow-nodes.ts";
import { providePaintScratchNodes } from "./paint-scratch-nodes.ts";
import { provideSprayNodes } from "./spray-nodes.ts";

/** Gives every car-look patch (materials, finish, detail map, seat draw, scratches, spray) and the lamp glow its node graph; called when the WebGPU path boots. */
export function provideCarLookNodes(): void {
  provideCarMaterialNodes();
  provideCarFinishNodes();
  provideSeatNodes();
  providePaintScratchNodes();
  provideSprayNodes();
  provideLampGlowNodes();
}
