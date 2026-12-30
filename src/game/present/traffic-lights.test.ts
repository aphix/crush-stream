import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { HEADING_DX, HEADING_DZ, buildRoadNetwork } from "../world/openworld/openworld-roads.ts";
import { openWorldGeometry } from "../world/openworld/openworld-layout.ts";
import { LAYOUT } from "../world/openworld/openworld-constants.ts";
import { CYCLE_SECONDS, LIGHT, lightState, phaseOfApproach, SIGNAL_PHASE } from "../ai/openworld-traffic/traffic-lights.ts";
import { REG_SIGN, SPEED_LIMIT_MPH, TrafficLightArt, paintRegulatorySigns } from "./traffic-lights.ts";

/** A walker's head clears a plate whose bottom is at least this high (m). */
const WALKER_CLEAR = 2;
const NORMAL_TOL = 1e-6;

const painted: string[] = [];
const context: object = new Proxy(
  {},
  {
    get: (_target, key) => (key === "fillText" ? (text: string) => void painted.push(text) : () => context),
    set: () => true,
  },
);

beforeAll(() => {
  Object.assign(globalThis, { document: { createElement: () => ({ width: 0, height: 0, getContext: () => context }) } });
});

/** Where instance `index` stands and the way its plate's printed face points. */
function plateOf(mesh: THREE.InstancedMesh, index: number): { position: THREE.Vector3; normal: THREE.Vector3 } {
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(index, matrix);
  const position = new THREE.Vector3().setFromMatrixPosition(matrix);
  const normal = new THREE.Vector3(0, 0, 1).transformDirection(matrix);
  return { position, normal };
}

describe("given the open world's signal poles", () => {
  const network = buildRoadNetwork(openWorldGeometry(LAYOUT));
  const heads: { heading: number }[] = [];
  for (let junction = 0; junction < network.junctionCount; junction++) {
    for (let heading = 0; heading < 4; heading++) if (network.neighbour[junction * 4 + ((heading + 2) % 4)]! >= 0) heads.push({ heading });
  }

  it("when they are drawn, then every head has a SPEED LIMIT and a NO TURN ON RED plate facing the traffic it faces, both over a walker's head", () => {
    const art = new TrafficLightArt(network);
    expect(art.speedSigns.count).toBe(art.heads);
    expect(art.noTurnSigns.count).toBe(art.heads);
    expect(art.heads).toBe(heads.length);
    for (let index = 0; index < art.heads; index++) {
      const heading = heads[index]!.heading;
      for (const mesh of [art.speedSigns, art.noTurnSigns]) {
        const { position, normal } = plateOf(mesh, index);
        expect(normal.x, `head ${index} plate faces its traffic`).toBeCloseTo(-HEADING_DX[heading]!, 5);
        expect(normal.z, `head ${index} plate faces its traffic`).toBeCloseTo(-HEADING_DZ[heading]!, 5);
        expect(Math.abs(normal.y)).toBeLessThan(NORMAL_TOL);
        expect(position.y - REG_SIGN.height / 2, `head ${index} plate bottom`).toBeGreaterThanOrEqual(WALKER_CLEAR);
      }
    }
    art.dispose();
  });

  // mutation: sed -i 's/setHex(turn === LIGHT.green ? LIT.green/setHex(turn === LIGHT.green ? OFF/' src/game/present/traffic-lights.ts
  it("when a left turn has its green, then that approach shows a red lamp and a green arrow, its round green lamp dark, and the arrow points to its traffic's left", () => {
    const art = new TrafficLightArt(network);
    const seconds = Array.from({ length: CYCLE_SECONDS }, (_, second) => second).find((second) => lightState(0, SIGNAL_PHASE.northSouthLeft, second) === LIGHT.green)!;
    art.update(seconds);
    const head = art["headList"].findIndex(({ junction, heading }) => junction === 0 && phaseOfApproach(heading, false) === SIGNAL_PHASE.northSouthThrough);
    const shown = (mesh: THREE.InstancedMesh, index: number): THREE.Color => {
      const colour = new THREE.Color();
      mesh.getColorAt(index, colour);
      return colour;
    };
    const [red, green, arrow] = [shown(art["lamps"], head * 4), shown(art["lamps"], head * 4 + 2), shown(art["arrows"], head)];
    expect(red.r, "the red lamp is lit").toBeGreaterThan(0.9);
    expect(green.g, "the round green one is dark").toBeLessThan(0.1);
    expect(arrow.g > 0.5 && arrow.r < 0.1, `the arrow is green: ${arrow.getHexString()}`).toBe(true);
    // A plane that faces its traffic has that traffic's left at its own -x, and its tip is its one corner on the middle line.
    const corners = art["arrows"].geometry.getAttribute("position");
    const tip = Array.from({ length: corners.count }, (_, at) => at).find((at) => corners.getY(at) === 0)!;
    expect(corners.getX(tip), "the arrow's tip").toBeLessThan(0);
    art.dispose();
  });

  it("when the plates are painted, then one reads SPEED LIMIT 25 and the other NO TURN ON RED", () => {
    painted.length = 0;
    paintRegulatorySigns(context as CanvasRenderingContext2D);
    expect(painted.join(" ")).toBe(`SPEED LIMIT ${SPEED_LIMIT_MPH} NO TURN ON RED`);
    expect(SPEED_LIMIT_MPH).toBe(25);
  });
});
