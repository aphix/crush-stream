import { describe, expect, it } from "vitest";
import { setImmediate as yieldToLoop } from "node:timers/promises";
import * as THREE from "three";
import { TIME_OF_DAY, TIMES_OF_DAY } from "../match/types.ts";
import { courseDay, sunElevation, sunOffset } from "./engine-world.ts";
import { rowElevation, SKY_DRAWN, SKY_LOOKS, SkyDome, skyDetailFor, uAtNorth, type SkyDetail, type SkyMode } from "./sky-dome.ts";
import { MOON_RADIUS, RACE_MOON_RADIUS, SANDBOX_SKY } from "./sky-procedural.ts";
import type { FxTier } from "./engine-post.ts";

/** The sun's place before times of day: every course's daylight was lit from here. */
const OLD_SUN = new THREE.Vector3(-10, 22, 9);
const DEG = Math.PI / 180;

describe("given the race's times of day: the sky pictures and the light", () => {
  it("when the race runs by day, then the sun shines from exactly where it always has", () => {
    const off = sunOffset(TIME_OF_DAY.day, new THREE.Vector3());
    expect(off.distanceTo(OLD_SUN), `the day's sun at (${off.x}, ${off.y}, ${off.z})`).toBeLessThan(1e-9);
  });

  it("when a course with no daylight of its own is lit, then its sky (and fog) colour is the course's, not the studio's near-black", () => {
    expect(courseDay(null, "#9db3c7").sky).toBe(0x9db3c7);
    expect(courseDay({ sun: "#fff0d4", sunIntensity: 2.6, hemi: "#b7d0ea", fill: "#f6e2c8" }, "#a6c6e2").sky).toBe(0xa6c6e2);
  });

  it("when the race runs at sunset, then the sun comes in low (12-25°) from the day's side, at the day's height over the shadow box", () => {
    const el = sunElevation(TIME_OF_DAY.sunset);
    expect(el >= 12 * DEG - 1e-9 && el <= 25 * DEG, `${(el / DEG).toFixed(1)}°`).toBeTruthy();
    const off = sunOffset(TIME_OF_DAY.sunset, new THREE.Vector3());
    expect(Math.abs(Math.atan2(off.x, -off.z) - Math.atan2(OLD_SUN.x, -OLD_SUN.z)), "the same bearing").toBeLessThan(1e-9);
    expect(Math.abs(off.y - OLD_SUN.y), "the same height").toBeLessThan(1e-9);
  });

  for (const time of TIMES_OF_DAY) {
    const look = SKY_LOOKS[time];
    it(`when the ${time} sky is drawn, then its disc (if any) lands on the light's bearing, and its strip runs from under the horizon to well above it`, () => {
      const bearing = Math.atan2(OLD_SUN.x, -OLD_SUN.z);
      const u0 = uAtNorth(look, bearing);
      expect(u0 >= 0 && u0 < 1, `u at north ${u0}`).toBeTruthy();
      if (look.disc) {
        // The shader's u at the light's bearing is the disc's column.
        const u = (((bearing / (2 * Math.PI) + u0) % 1) + 1) % 1;
        expect(Math.abs(u * look.width - look.disc.column), `u ${u * look.width} against column ${look.disc.column}`).toBeLessThan(1e-6);
        expect(rowElevation(look, look.disc.row), "the disc above the horizon").toBeGreaterThan(0);
      }
      expect(rowElevation(look, look.height - 1), "the bottom row under the horizon").toBeLessThan(0);
      expect(rowElevation(look, 0), `the top row at ${(rowElevation(look, 0) / DEG).toFixed(0)}°`).toBeGreaterThan(40 * DEG);
    });
  }
});

describe("given the Sky setting and the FX tier", () => {
  const rows: { mode: SkyMode; tier: FxTier; detail: SkyDetail }[] = [
    { mode: "auto", tier: "minimal", detail: "off" },
    { mode: "auto", tier: "off", detail: "off" },
    { mode: "auto", tier: "low", detail: "half" },
    { mode: "auto", tier: "high", detail: "full" },
    { mode: "auto", tier: "ultra", detail: "full" },
    { mode: "on", tier: "minimal", detail: "gradient" },
    { mode: "on", tier: "off", detail: "gradient" },
    { mode: "on", tier: "low", detail: "half" },
    { mode: "on", tier: "high", detail: "full" },
    { mode: "full", tier: "minimal", detail: "full" },
    { mode: "full", tier: "off", detail: "full" },
    { mode: "full", tier: "low", detail: "full" },
    { mode: "full", tier: "ultra", detail: "full" },
    { mode: "off", tier: "minimal", detail: "off" },
    { mode: "off", tier: "low", detail: "off" },
    { mode: "off", tier: "high", detail: "off" },
    { mode: "off", tier: "ultra", detail: "off" },
  ];
  for (const row of rows) {
    it(`when the sky is ${row.mode} on the ${row.tier} tier, then it draws ${row.detail}`, () => {
      expect(skyDetailFor(row.mode, row.tier)).toBe(row.detail);
    });
  }
});

describe("given a procedural sky cover, the Sky setting and the FX tier", () => {
  const rows: { mode: SkyMode; tier: FxTier; detail: SkyDetail }[] = [
    { mode: "auto", tier: "off", detail: "off" },
    { mode: "auto", tier: "minimal", detail: "off" },
    { mode: "auto", tier: "low", detail: "procedural" },
    { mode: "auto", tier: "high", detail: "procedural" },
    { mode: "auto", tier: "ultra", detail: "procedural" },
    { mode: "on", tier: "off", detail: "procedural" },
    { mode: "on", tier: "minimal", detail: "procedural" },
    { mode: "on", tier: "low", detail: "procedural" },
    { mode: "on", tier: "high", detail: "procedural" },
    { mode: "on", tier: "ultra", detail: "procedural" },
    { mode: "full", tier: "off", detail: "procedural" },
    { mode: "full", tier: "minimal", detail: "procedural" },
    { mode: "full", tier: "low", detail: "procedural" },
    { mode: "full", tier: "high", detail: "procedural" },
    { mode: "full", tier: "ultra", detail: "procedural" },
    { mode: "off", tier: "off", detail: "off" },
    { mode: "off", tier: "minimal", detail: "off" },
    { mode: "off", tier: "low", detail: "off" },
    { mode: "off", tier: "high", detail: "off" },
    { mode: "off", tier: "ultra", detail: "off" },
  ];
  for (const row of rows) {
    it(`when the sky is ${row.mode} on the ${row.tier} tier, then it draws ${row.detail}`, () => {
      expect(skyDetailFor(row.mode, row.tier, true)).toBe(row.detail);
    });
  }
});

describe("given a sandbox dome (no time of day) with a procedural cover", () => {
  it("when the procedural sky is asked for, then it draws with that cover and no texture, and hides once the cover and the detail go", () => {
    const dome = new SkyDome();
    dome.show(null, 0);
    dome.setProcedural(0.4);
    dome.setDetail("procedural");
    expect(dome.mesh.visible).toBe(true);
    expect(dome.drawn).toBe(SKY_DRAWN.procedural);
    expect(dome.textureBytes).toBe(0);
    expect(dome["mat"].uniforms.uCover!.value).toBe(0.4);
    dome.setProcedural(null);
    dome.setDetail("off");
    expect(dome.mesh.visible).toBe(false);
    expect(dome.drawn).toBe(SKY_DRAWN.off);
  });

  it("when the sandbox's night comes on, then the dome draws the night look with stars, and the day look without them when it goes", () => {
    const dome = new SkyDome();
    dome.show(null, 0);
    dome.setProcedural(0.4);
    dome.setDetail("procedural");
    const u = dome["mat"].uniforms;
    const horizon = (): string => `#${(u.horizonColor!.value as THREE.Color).getHexString()}`;
    dome.setNight(true);
    expect(horizon()).toBe(SANDBOX_SKY.night.horizon);
    expect(u.uStars!.value).toBe(1);
    dome.setNight(false);
    expect(horizon()).toBe(SANDBOX_SKY.day.horizon);
    expect(u.uStars!.value).toBe(0);
  });
});

describe("given a procedural dome with the moon's map in", () => {
  /** A dome drawing the procedural sky over a cover of 0.4, its moon's map held. */
  function nightDome(): { dome: SkyDome; read: (name: string) => unknown } {
    const dome = new SkyDome();
    dome.setProcedural(0.4);
    dome.setDetail("procedural");
    const { uniforms } = dome["mat"];
    uniforms.uMoonMap!.value = new THREE.Texture();
    return { dome, read: (name) => uniforms[name]!.value };
  }

  // mutation: sed -i 's/u.uMoonMap!.value === null ? 0 : moonShareAt(night)/moonShareAt(night)/' src/game/present/sky-dome.ts
  it("when the cycle goes from noon to midnight, then the moon's share goes from 0 to 1, and stays 0 while its map is not in: the plain disc in its full tint", () => {
    const { dome, read } = nightDome();
    dome.setCycle(0, 0);
    expect(read("uMoon"), "noon").toBe(0);
    dome.setCycle(0, 1);
    expect(read("uMoon"), "midnight").toBe(1);
    const glow = (read("uDiscTint") as THREE.Vector3).x;
    dome["mat"].uniforms.uMoonMap!.value = null;
    dome.setCycle(0, 1);
    expect(read("uMoon"), "no map").toBe(0);
    expect((read("uDiscTint") as THREE.Vector3).x, "the plain disc's tint over the moon's glow").toBeGreaterThan(glow);
  });

  // mutation: sed -i 's/-Math.cos(TURN \* turn));/Math.cos(TURN * turn));/' src/game/present/sky-dome.ts
  it("when the month turns, then the full moon's light comes from the eye's side, the new one's from behind it, a waxing half's from the right and a waning half's from the left, each from below", () => {
    const { dome, read } = nightDome();
    const light = (turn: number): THREE.Vector3 => {
      dome.setMoon(turn);
      return (read("uMoonLight") as THREE.Vector3).clone();
    };
    expect(light(0.5).z, "full").toBeCloseTo(1, 9);
    expect(light(0).z, "new").toBeCloseTo(-1, 9);
    const waxing = light(0.25);
    const waning = light(0.75);
    expect(waxing.x > 0.5 && waxing.y < 0, `waxing half (${waxing.x}, ${waxing.y})`).toBe(true);
    expect(waning.x < -0.5 && waning.y < 0, `waning half (${waning.x}, ${waning.y})`).toBe(true);
    expect(waxing.length(), "a direction").toBeCloseTo(1, 9);
  });

  // mutation: sed -i 's/ && this.cycle === null;/;/' src/game/present/sky-dome.ts
  it("when a race's night is shown, then its moon is the big one, all but full, whatever the city's calendar said; at the city's midnight it is the calendar's own size and turn again", () => {
    const { dome, read } = nightDome();
    dome.setMoon(0.25);
    const half = (read("uMoonLight") as THREE.Vector3).clone();
    dome.show(TIME_OF_DAY.night, 0);
    expect(read("uMoonRadius"), "a race night's moon (rad)").toBe(RACE_MOON_RADIUS);
    expect((read("uMoonLight") as THREE.Vector3).z, "lit from the eye's side: all but full").toBeGreaterThan(0.98);
    dome.setCycle(0, 1);
    expect(read("uMoonRadius"), "the city's moon (rad)").toBe(MOON_RADIUS);
    expect((read("uMoonLight") as THREE.Vector3).distanceTo(half), "the calendar's half moon").toBeLessThan(1e-12);
  });

  // mutation: sed -i 's/    u.uOvercast!.value = this.overcast;/    u.uOvercast!.value = 0;/' src/game/present/sky-dome.ts
  it("when the weather covers the sky and clears, then the clouds close and the player's own cover is back, whatever the hour set between", () => {
    const { dome, read } = nightDome();
    dome.setCover(1);
    dome.setCycle(0, 0.5);
    expect(read("uCover"), "the clouds under an overcast").toBe(1);
    expect(read("uOvercast"), "the overcast").toBe(1);
    dome.setCover(0);
    expect(read("uCover"), "the player's cover").toBe(0.4);
    expect(read("uOvercast"), "none").toBe(0);
  });
});

describe("given a page that decodes pictures", () => {
  // mutation: sed -i 's/^      void this.loadMoon();//' src/game/present/sky-dome.ts
  it("when a dome draws its first procedural sky by day, then the moon's map is asked for at once, once, and is in before any dusk", async () => {
    const real: unknown = Reflect.get(globalThis, "createImageBitmap");
    Object.assign(globalThis, { createImageBitmap: async () => ({}) });
    try {
      const dome = new SkyDome();
      const loads: string[] = [];
      const map = new THREE.Texture();
      Object.assign(dome, { load: async (file: string) => (loads.push(file), map) });
      dome.setProcedural(0.4);
      dome.setDetail("procedural");
      dome.setCycle(0, 0);
      dome.setDetail("off");
      dome.setDetail("procedural");
      expect(loads.join(), "asked for once").toBe("moon");
      await yieldToLoop();
      expect(dome["mat"].uniforms.uMoonMap!.value, "held by day").toBe(map);
    } finally {
      if (real === undefined) Reflect.deleteProperty(globalThis, "createImageBitmap");
      else Object.assign(globalThis, { createImageBitmap: real });
    }
  });
});

describe("given a race dome holding its strip", () => {
  it("when the procedural sky is asked for, then the strip is let go and no picture is loaded", async () => {
    const dome = new SkyDome();
    const loads: string[] = [];
    let loaded: Promise<unknown> = Promise.resolve();
    Object.assign(dome, {
      load: (file: string) => {
        loads.push(file);
        loaded = Promise.resolve(new THREE.Texture({ width: 64, height: 16, close() {} }));
        return loaded;
      },
    });
    dome.show(TIME_OF_DAY.day, 0);
    dome.setDetail("full");
    await loaded;
    expect(dome.textureBytes, "the control: the strip is held").toBeGreaterThan(0);
    dome.setDetail("procedural");
    expect(dome.textureBytes).toBe(0);
    expect(dome.drawn).toBe(SKY_DRAWN.procedural);
    expect(loads.join(), "the one load, the strip's").toBe(TIME_OF_DAY.day);
  });
});

describe("given a race's sky dome", () => {
  it("when its detail goes gradient, then off, then gradient again, then it draws only while on and holds no texture", () => {
    const dome = new SkyDome();
    dome.show(TIME_OF_DAY.sunset, 0);
    expect(dome.mesh.visible, "no detail asked for yet").toBe(false);
    dome.setDetail("gradient");
    expect(dome.mesh.visible).toBe(true);
    expect(dome.textureBytes).toBe(0);
    dome.setDetail("off");
    expect(dome.mesh.visible).toBe(false);
    dome.setDetail("gradient");
    expect(dome.mesh.visible).toBe(true);
    dome.show(null, 0);
    expect(dome.mesh.visible, "no time of day: no sky").toBe(false);
  });

  it("when it is built, then it draws after every opaque surface, so the depth test skips what they cover", () => {
    expect(new SkyDome().mesh.renderOrder).toBeGreaterThan(1e9);
  });
});
