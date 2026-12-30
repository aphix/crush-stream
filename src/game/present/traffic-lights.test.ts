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

  it("when the blocks to the west have no power, then no lamp and no arrow of their junctions is lit at any time of the cycle, every other junction shows its red, and all do once it is back", () => {
    const art = new TrafficLightArt(network);
    const colour = new THREE.Color();
    /** How many of the junctions west of the middle, and of the rest, show any light. */
    const litAt = (second: number): { west: number; east: number } => {
      art.update(second);
      const lit = { west: new Set<number>(), east: new Set<number>() };
      for (const [head, { junction }] of art["headList"].entries()) {
        const side = network.junctionX[junction]! < 0 ? lit.west : lit.east;
        for (let lamp = 0; lamp < 3; lamp++) {
          art["lamps"].getColorAt(head * 4 + lamp, colour);
          if (Math.max(colour.r, colour.g) > 0.4) side.add(junction);
        }
        art["arrows"].getColorAt(head, colour);
        if (Math.max(colour.r, colour.g) > 0.4) side.add(junction);
      }
      return { west: lit.west.size, east: lit.east.size };
    };
    const all = litAt(0);
    expect(all.west, "control: lit in the west with power").toBeGreaterThan(0);
    art.darken((x) => x < 0);
    for (let second = 0; second < CYCLE_SECONDS; second += 5) {
      expect(litAt(second).west, `lit in the west at ${second} s`).toBe(0);
      expect(litAt(second).east, `lit in the east at ${second} s`).toBe(all.east);
    }
    art.darken(() => false);
    expect(litAt(0).west, "lit in the west again").toBe(all.west);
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
