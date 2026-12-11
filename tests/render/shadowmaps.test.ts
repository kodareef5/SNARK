// The sun's shadow maps as numbers and text (shadowtext.ts, shadowfilter.ts): the taps share a lookup out over the
// texels as the filter's kernel says, a pixel hands over to the next cascade in even steps and the farthest fades out,
// the lit programs carry the tier's shadows, the maps' bytes, the far map's two layers among them, come off the card's
// budget and keep their places through a governor's step, the rasterizer lights as if in the sun, and the game asks the device what its compared lookups give and
// leaves the context as it was.
import { texgenBytes } from "../../client/core/texgen/layers.ts";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FACADE_TIERS } from "../../client/core/render/facade.ts";
import { TIERS, forTouch, looksFar, tierOf } from "../../client/core/assets/tiers.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { GL } from "../../client/core/devicegpu.ts";
import { ladder } from "../../client/core/governor.ts";
import { tierWithout } from "../../client/core/passes.ts";
import { FLAT_TERRAIN_VERTEX } from "../../client/core/render/glsl.ts";
import { FRAME, FRAME_FLOATS, MAX_CASCADES } from "../../client/core/render/packet.ts";
import { PROGRAMS, UNIT } from "../../client/core/render/programs.ts";
import { Scene } from "../../client/core/render/scene.ts";
import "../../client/core/render/city-late.ts";
import { Cascades } from "../../client/core/render/shadow.ts";
import { zoomed } from "../../client/core/optics.ts";
import { FOV_MAX } from "../../client/core/settings.ts";
import { Rng } from "../../shared/rng.ts";
import { comparedLookup } from "../../client/core/render/shadowfilter.ts";
import { DEPTH_VERTEX, EDGE, axisWeights, clampDepth, handOver, shadowBytes, shadowCascade, shadowKernel, shadowLayer, shadowLayers } from "../../client/core/render/shadowtext.ts";
import { skyFrame, theSky } from "../../client/core/render/sky.ts";
import { lit } from "../../client/core/render/surface.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { Heightfield, TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { fakeGl } from "../fixtures/gl.ts";
import { corePack } from "../fixtures/pack.ts";

test("the taps share a lookup out over the texels as the kernel says, for 1, 4 and 9 taps", () => {
  const out = new Float64Array(6);
  for (const m of [1, 2, 3]) {
    for (let k = 0; k < 40; k++) {
      const s = k / 40;
      axisWeights(m, s, out);
      for (let j = 0; j < 2 * m; j++) expect(out[j]!).toBeCloseTo(shadowKernel(m, j - m + 1 - s), 12);
      expect(out.subarray(0, 2 * m).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    }
  }
  // A tent a texel either side, a tent two either side, and a bell three either side.
  expect([1, 2, 3].map((m) => [shadowKernel(m, 0), shadowKernel(m, m)])).toEqual([[1, 0], [0.5, 0], [4 / 12, 0]]);
});

test("over the last tenth of its sphere a pixel hands over to the next cascade in sixteenths, and the farthest fades out", () => {
  const spheres = [0, 0, 5, 10, 0, 0, 30, 40];
  const share = (z: number, k: number): number => Math.abs(z - spheres[k * 4 + 2]!) / spheres[k * 4 + 3]!;
  expect(new Set(Array.from({ length: 16 }, (_, i) => handOver(i & 3, i >> 2))).size).toBe(16);
  for (const t of [0.5, 0.9, 0.925, 0.95, 0.975, 0.999]) {
    const z = 5 + t * 10;
    let next = 0;
    for (let i = 0; i < 16; i++) next += shadowCascade(0, 0, z, spheres, 2, i & 3, i >> 2).cascade;
    expect(next / 16).toBeCloseTo(Math.max(0, (t - 1 + EDGE) / EDGE), 1);
  }
  expect(shadowCascade(0, 0, 60, spheres, 2, 0, 0)).toEqual({ cascade: 1, fade: 0 });
  expect(shadowCascade(0, 0, 68, spheres, 2, 0, 0).fade).toBeCloseTo((share(68, 1) - 1 + EDGE) / EDGE, 9);
  expect(shadowCascade(0, 0, 71, spheres, 2, 0, 0).cascade).toBe(-1);
  expect(shadowCascade(0, 0, 7, spheres, 0, 0, 0).cascade).toBe(-1);
});

test("through an 8x scope all 16 pattern places hold a point 8.6 m ahead", () => {
  const cam = new Camera();
  [cam.x, cam.y, cam.z, cam.yaw, cam.pitch] = [3000, 1.7, 3000, 0.4, -0.05];
  cam.fovY = zoomed((70 * Math.PI) / 180, 8);
  const c = new Cascades();
  c.fit(cam, 0.3, 0.8, 0.52, tierOf("high").shadows, 0);
  const cp = Math.cos(cam.pitch);
  const [x, y, z] = [Math.sin(cam.yaw) * cp * 8.6, Math.sin(cam.pitch) * 8.6, Math.cos(cam.yaw) * cp * 8.6];
  const share = (k: number): number => Math.hypot(x - c.sphere[k * 4]!, y - c.sphere[k * 4 + 1]!, z - c.sphere[k * 4 + 2]!) / c.sphere[k * 4 + 3]!;
  const held = Array.from({ length: 16 }, (_, i) => shadowCascade(x, y, z, c.sphere, c.count, i & 3, i >> 2).cascade).filter((k) => k >= 0 && share(k) < 1);
  expect(held.length).toBe(16);
});

test("on every lens and lit tier a pixel takes only a cascade whose sphere holds it", () => {
  const rng = new Rng(41);
  const base = (70 * Math.PI) / 180;
  const lenses = [base, zoomed(base, 2), zoomed(base, 4), zoomed(base, 8), (FOV_MAX * Math.PI) / 180];
  const c = new Cascades();
  let checked = 0;
  for (const name of ["medium", "high", "ultra"]) {
    for (const fovY of lenses) {
      const cam = new Camera();
      [cam.x, cam.y, cam.z, cam.yaw, cam.pitch, cam.fovY] = [rng.range(0, 8192), 1.7, rng.range(0, 8192), rng.range(-Math.PI, Math.PI), rng.range(-0.5, 0.5), fovY];
      c.fit(cam, 0.3, 0.8, 0.52, tierOf(name).shadows, 0);
      const cp = Math.cos(cam.pitch);
      const f = [Math.sin(cam.yaw) * cp, Math.sin(cam.pitch), Math.cos(cam.yaw) * cp];
      const share = (k: number, p: number[]): number => Math.hypot(p[0]! - c.sphere[k * 4]!, p[1]! - c.sphere[k * 4 + 1]!, p[2]! - c.sphere[k * 4 + 2]!) / c.sphere[k * 4 + 3]!;
      for (let n = 0; n < 400; n++) {
        // Along the view and off it, out to past the farthest sphere.
        const d = c.splits[c.count]! * 1.2 * rng.float() ** 2;
        const aside = d * Math.tan(fovY / 2) * rng.range(-2, 2);
        const up = d * Math.tan(fovY / 2) * rng.range(-1.2, 1.2);
        const p = [f[0]! * d + Math.cos(cam.yaw) * aside, f[1]! * d + up, f[2]! * d - Math.sin(cam.yaw) * aside];
        const some = Array.from({ length: c.count }, (_, k) => share(k, p) < 1).some(Boolean);
        for (let i = 0; i < 16; i++) {
          const k = shadowCascade(p[0]!, p[1]!, p[2]!, c.sphere, c.count, i & 3, i >> 2).cascade;
          if (k < 0) expect(some).toBe(false);
          else expect(share(k, p)).toBeLessThan(1);
          checked++;
        }
      }
    }
  }
  expect(checked).toBe(3 * 5 * 400 * 16);
});

test("the lit tiers look the sun's shadow up as their tier says, with the same texts down the governor's steps, a device that compares hard in the shader, and casters keep the view's heights", () => {
  for (const tier of TIERS) {
    for (const name of ["flat", "terrain", "seeThrough", "far", "surface"]) {
      const p = PROGRAMS[name]!(tier, "rgba");
      const pad = name === "flat" || name === "seeThrough" ? "#define TRANSFER_CUT\n" : "";
      // The programs that may draw a node clip a cut tree (fell-cut.ts), defined last.
      const cut = name === "flat" || name === "far" ? "#define FELL_CUT\n" : "";
      if (!tier.lit) {
        if (name !== "surface") expect([p.defines, "uShadow" in p.samplers]).toEqual([`#define ROAD_LIGHT_CARS ${tier.roadLightCars}\n${pad}${cut}`, false]);
        continue;
      }
      const { taps, size } = tier.shadows;
      // The finishes' relief is read on the tiers that keep it, by every program that wears the finishes.
      const relief = tier.relief && name !== "surface" ? "#define WORLD_RELIEF\n" : "";
      // Its reads of the finishes are held to what the card holds as its anisotropy reads (world-surfaces.ts worldGrad).
      const slant = name !== "surface" ? `#define WORLD_TAPS ${Math.max(1, tier.anisotropy).toFixed(1)}\n` : "";
      // A near static's walls are weathered where the finishes are read in full.
      const weather = name === "flat" || name === "seeThrough" ? `#define WORLD_WEATHER\n${tier.finishes >= 1024 ? "#define WORLD_EDGES\n" : "#define WORLD_EDGE_LINE\n"}` : "";
      // Its facades' parts and marks where it weathers, with rooms behind glass where the tier draws them (facade.ts), and
      // a tier with contact defines its bodies' contact after (contact.ts), and one with roofs what stands overhead (roof.ts).
      // Every tier with shadows takes an orb's own shadow (orb-light.ts `orbShade`), defined after the lamp's; the
      // ground lights by an orb on every lit tier, and all else on high and ultra; a field's meeting line is drawn as the tier
      // says (field-line.ts). Fire lights where the tier carries its light (fire-lights.ts).
      const facades = weather && FACADE_TIERS[tier.name] ? `#define FACADE\n${FACADE_TIERS[tier.name]!.reflect ? "#define FACADE_ROOMS\n" : ""}` : "";
      // The ground's asphalt and sand wear where the finishes are read in full (world-surfaces.ts roadWorn).
      const road = name === "terrain" && tier.finish === "full" ? "#define WORLD_ROAD\n" : "";
      // A textured draw wears a bent kerb (bend.ts), and a built piece past worn its core (surface.ts), where the finishes are read in full.
      const street = name === "flat" || name === "seeThrough" ? "#define STREET_FINISH\n#define STREET\n" : name === "surface" ? `#define STREET\n${tier.finish === "full" ? "#define BENT_WEAR\n#define PIECE_SPALL\n" : ""}` : "";
      const cells = pad ? pad + "#define TEK_CELLS\n" : "";
      // The near ground, statics and far meshes fade into the far look where the tier draws one (programs.ts fadeOf).
      const fade = ["flat", "terrain", "far"].includes(name) && looksFar(tier) ? "#define LOOK_FADE\n" : "";
      expect(p.defines).toBe(`${name === "surface" ? "#define TRANSFER_CUT\n" : ""}${road}${street}${relief}${slant}${weather}${facades}${fade}#define SHADOW_CASCADES ${MAX_CASCADES}\n#define SHADOW_TAPS ${Math.sqrt(taps)}\n#define SHADOW_SIZE ${size}.0\n${tier.shadows.lamp ? "#define LAMP\n" : ""}#define ORB_SHADE\n${(name === "terrain" ? tier.orb.ground : tier.orb.light) ? "#define ORB_LIGHT\n" : ""}${tier.fields.line > (name === "terrain" ? 0 : 1) ? "#define FIELD_LINE\n" : ""}${tier.fires.lights > 0 ? "#define FIRE_LIGHT\n" : ""}#define ROAD_LIGHT_CARS ${tier.roadLightCars}\n${tier.contact ? "#define CONTACT\n" : ""}${tier.roofs ? "#define ROOF\n" : ""}${cells}${cut}`);
      expect(p.samplers.uShadow).toBe(UNIT.shadow);
      expect(PROGRAMS[name]!(tier, "rgba", true).defines).toContain(`${size}.0\n#define SHADOW_HARD\n`);
      // One cascade fewer, none, or shadows turned off: the lookup stops at the frame's cascades, and nothing is compiled again.
      for (const touch of [false, true]) {
        const top = forTouch(tier, touch);
        const steps = [...ladder(top, 2).map((l) => l.tier), tierWithout(top, new Set(["shadows" as const]))];
        expect(steps.some((t) => t.shadows.cascades === 0)).toBe(true);
        for (const t of steps) expect(PROGRAMS[name]!(t, "rgba")).toEqual(PROGRAMS[name]!(top, "rgba"));
      }
    }
  }
  // What lies sunward of a cascade is flattened onto its near face; the ground is placed by the view's own text.
  expect(DEPTH_VERTEX).toContain("gl_Position.z = max(gl_Position.z, -gl_Position.w);\n}");
  expect(clampDepth(FLAT_TERRAIN_VERTEX).startsWith(FLAT_TERRAIN_VERTEX.slice(0, -2))).toBe(true);
  expect(PROGRAMS.depthTerrainWindow!(tierOf("medium"), "rgba").samplers.uHeight).toBe(UNIT.windowHeights);
});

test("a tier's maps are a 16-bit layer a cascade, two far, and a lamp's on high and ultra: 32, 48 and 56 MB", () => {
  expect(TIERS.map((t) => shadowBytes(t.shadows) / 2 ** 20)).toEqual([0, 32, 48, 56]);
  // A phone's maps are 1,024 a side, with no lamp's.
  expect(["medium", "high"].map((t) => shadowBytes(forTouch(tierOf(t), true).shadows) / 2 ** 20)).toEqual([8, 10]);
  const reg = compileContent(CORE_CONTENT).registry!;
  const dims = { chunksX: 1, chunksZ: 1 };
  const hf = new Heightfield(dims, TERRAIN_CELL, -32, 1 / 256);
  const scene = new Scene({ dims, hf, structs: new StructureStore(dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts) }, reg, corePack());
  const cam = new Camera();
  [cam.x, cam.y, cam.z] = [32, 2, 32];
  const reserved = (tier: string): number => {
    scene.assets.tier = { ...tierOf(tier), reflectionHz: 0 };
    scene.build(cam, null);
    return scene.assets.residency.reserved;
  };
  // And on medium the walls' weathering masks, made on the card at 512 a side (world-surfaces.ts weatherSide).
  expect(reserved("medium") - reserved("lowpoly")).toBe(shadowBytes(tierOf("medium").shadows) + texgenBytes(512));
});

test("a governor step keeps the shadow array: the shell makes it again only for another side or layer count", () => {
  for (const name of ["medium", "high", "ultra"]) {
    const levels = ladder(tierOf(name), 2);
    const at = levels.findIndex((l) => l.name === "one cascade fewer");
    const [more, fewer] = [levels[at - 1]!.tier.shadows, levels[at]!.tier.shadows];
    expect(fewer.cascades).toBe(more.cascades - 1);
    expect([shadowLayers(fewer), shadowLayer(MAX_CASCADES, fewer), shadowBytes(fewer)]).toEqual([shadowLayers(more), shadowLayer(MAX_CASCADES, more), shadowBytes(more)]);
  }
  // The shell cannot be run here (tests may not import client/shell), so its text is held to that.
  const text = readFileSync(join(import.meta.dir, "../../client/shell/gl.ts"), "utf8");
  const from = text.indexOf("  private shadows(");
  const body = text.slice(from, text.indexOf("\n  }\n", from));
  expect(body).toContain("layers = p.lit ? shadowLayers(p.tier.shadows) : 0;");
  expect(body).toContain("if (map.size !== size || map.targets.length !== layers) {");
  expect(body.match(/deleteTexture/g)?.length).toBe(1);
  expect(body).toContain("gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, p.farRow, p.farLayer, size, p.farRows,");
  expect(body).toContain("map.targets[shadowLayer(k, p.tier.shadows)]");
});

test("the rasterizer lights as if in the sun, and a pixel out of it loses the sun's own light and nothing else", () => {
  const frame = new Float32Array(FRAME_FLOATS);
  skyFrame(10, theSky(), frame);
  const [albedo, mro, n, v, mirror] = [[0.4, 0.3, 0.2], [1, 0.5, 0], [0, 1, 0], [0.6, 0.8, 0], [0.2, 0.3, 0.5]];
  const [a, b, c] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  lit(a, albedo, mro, n, v, frame, mirror);
  lit(b, albedo, mro, n, v, frame, mirror, 1);
  expect(a).toEqual(b);
  lit(b, albedo, mro, n, v, frame, mirror, 0);
  frame.fill(0, FRAME.sunColor, FRAME.sunColor + 3);
  lit(c, albedo, mro, n, v, frame, mirror);
  expect(b).toEqual(c);
  expect(a[0]!).toBeGreaterThan(b[0]! * 1.5);
});

test("the game asks what compared lookups give as the device probe does, and leaves the context as it found it", () => {
  const answer = (pixels: number[]) => {
    const gl = fakeGl({ read: (out) => pixels.forEach((r, i) => out.set([r, 0, 0, 255], i * 4)) });
    const kind = comparedLookup(gl);
    return { kind, depth: gl.state.get(GL.DEPTH_CLEAR_VALUE), program: gl.state.get(GL.CURRENT_PROGRAM), framebuffer: gl.state.get(GL.DRAW_FRAMEBUFFER_BINDING) };
  };
  expect(answer([128, 64, 0, 255])).toEqual({ kind: "filtered", depth: 1, program: null, framebuffer: null });
  expect(answer([255, 255, 0, 255]).kind).toBe("hard");
  expect(answer([0, 0, 0, 0]).kind).toStartWith("did not render");
});
