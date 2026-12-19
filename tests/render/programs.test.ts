import { EelCurrent } from "../../client/core/render/eel-current.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { CUE_DEAD, CUE_OUT } from "../../shared/anim/pose.ts";
// What a renderer is handed besides draws: the programs it compiles, the units their samplers read, and the frame
// block every lit program shares.
import { expect, test } from "bun:test";
import { MATERIAL_RECIPES } from "../../content/texgen/materials.ts";
import { TIERS, forTouch, tierOf } from "../../client/core/assets/tiers.ts";
import { lateGradient } from "../fixtures/glsl.ts";
import { flatRoadBeams } from "../../client/core/render/road-beams.ts";
import { FLAT_BODY_FRAGMENT, FLAT_FRAGMENT, FLAT_MESH_VERTEX, FLAT_TERRAIN_VERTEX } from "../../client/core/render/glsl.ts";
import { tekPhaseFragment, tekPhaseVertex } from "../../client/core/render/tek-phase.ts";
import { digitFragment } from "../../client/core/render/digitize.ts";
import { HAND_FAR, HAND_NEAR } from "../../client/core/render/hand.ts";
import { ROAD_LIGHT_AT, ROAD_LIGHT_CARS, ROAD_LIGHT_LANES, FIELDS_AT, FIELD_LANES, DRY_AT, DRY_LANES, FIRES_AT, FIRE_LIGHTS, MIRAGE_AT, ORB_AT, ORB_LANES, DROPS_AT, DROP_LANES, CAST_AT, GLASS_AT, LAMP_AT, DRAW_BLEND, DRAW_DETAILS, DRAW_EMISSIVE, DRAW_CUTOUT, DRAW_SKINNED, DRAW_PULLED, DRAW_TEXTURED, DRAW_TWO_SIDED, DRAW_WATER, texturedFlags, FRAME, FRAME_BLOCK, FRAME_FLOATS, FramePacket, MAX_CASCADES, MAX_TIRE_CONTACTS, MAX_CONTACTS, MAX_WATER_MARKS, MAX_WATER_HITS, ROOF_AT, WATER_HIT_COUNT, WATER_HIT_LANES, WATER_HITS_AT, WATER_MARK_COUNT, WATER_PATHS, WATER_BOUNDS, WATER_MARKS, SHORE_AT, OPTIC_AT, MADE_AT, WINDOW_AT, FAR_LOOK_AT, FAR_LOOK_NEAR, FAR_LOOK_ON } from "../../client/core/render/packet.ts";
import { LATE, PROGRAM, PROGRAMS, UNIT, detailProgram, drawProgram, farProgram, tierPrograms, type ProgramText } from "../../client/core/render/programs.ts";
// The orb's program is a tier's once its late text has come, as it has here.
import "../../client/core/render/orb-late.ts";
import { MATERIAL_CUTOUT, MATERIAL_SPRAY, MATERIAL_TWO_SIDED, type PackMaterial } from "../../shared/pack/pack.ts";
import { TEXTURE_FORMATS } from "../../shared/pack/texture.ts";
import "../../client/core/render/splash-late.ts";
import "../../client/core/render/fell-late.ts";
import "../../client/core/render/field-sight.ts";
import "../../client/core/effects-late.ts";
import { Camera } from "../../client/core/render/camera.ts";
import type { Characters } from "../../client/core/render/characters.ts";
import type { CombatEvent } from "../../client/core/session.ts";
import { Collector } from "../../client/core/render/collector.ts";
import { Shock } from "../../client/core/render/sting.ts";
import { Pose } from "../../shared/anim/clip.ts";
import { HUMAN, B_CHEST, B_HAND_L } from "../../shared/anim/human.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { stingLight } from "../../client/core/wyvern-fx.ts";
import { WyvernLight } from "../../client/core/render/wyvern.ts";
import type { Frame } from "../../client/core/render/pass.ts";

test("zoom keeps full facades sharp and simplified towers banded while fading", () => {
  for (const [draw, city] of [[PROGRAM.flat, PROGRAM.cityFar], [PROGRAM.far, PROGRAM.cityFade]] as const) {
    expect(farProgram(draw, FAR_LOOK_NEAR, true, false)).toBe(draw);
    expect(farProgram(draw, FAR_LOOK_NEAR, false, true)).toBe(draw);
    expect(farProgram(draw, FAR_LOOK_NEAR, true, true)).toBe(city);
    expect(farProgram(draw, FAR_LOOK_ON, true, true)).toBe(city);
  }
});

/** A program's name, from its number. */
const named = (n: number): string => Object.keys(PROGRAMS)[n]!;

test("only visible collector pulses take cards and missed pulses cost two", () => {
  const light = new Collector(), cam = new Camera();
  cam.z = 100;
  cam.update();
  const actors = { drawnPlace: () => null } as unknown as Characters;
  const frame = { cam, tier: { details: { pool: 24 } }, now: 5 } as Frame;
  const pulse = { seed: 1, reason: 1, x: 0, y: 0, z: 60, vx: 0, vy: 3, vz: 78 } as CombatEvent;
  light.pulse(pulse, 0);
  light.pulse({ ...pulse, seed: 2, z: 120, vz: 139, reason: 0 }, 0);
  light.prepare(frame, actors);
  expect(light.count).toBe(2);
  light.prepare({ ...frame, tier: tierOf("high") } as Frame, actors);
  expect(light.count).toBe(2);
  cam.yaw = Math.PI;
  cam.update();
  light.prepare({ ...frame, tier: tierOf("high") } as Frame, actors);
  expect(light.count).toBe(4);
  light.prepare({ ...frame, tier: tierOf("high"), now: 500 } as Frame, actors);
  expect(light.count).toBe(0);
});

test("the collector uses the late beam shader on both render paths", () => {
  const light = new Collector(), packet = new FramePacket();
  const draws: number[] = [];
  light.count = 1;
  light.draw({
    cam: { depth: () => 0, passesOf: () => 3 }, packet,
    put: { drawDetails: (_first: number, _count: number, flags: number) => draws.push(detailProgram(flags)) },
  } as unknown as Frame);
  expect(draws).toEqual([PROGRAM.wyvern]);
  for (const tier of [tierOf("high"), tierOf("lowpoly")]) {
    expect(PROGRAMS.details!(tier, "rgba").fragment).not.toContain("collectorLight");
    expect(PROGRAMS.wyvern!(tier, "rgba").fragment).toContain("collectorLight");
  }
});

test("the translucent bell lights its moving ribs only on the jellyfish", () => {
  const p = new FramePacket(), high = tierOf("high");
  const material = { id: "core:cnidaria/cnidaria", mask: 0 } as PackMaterial;
  p.drawFlags[0] = DRAW_SKINNED | DRAW_BLEND | DRAW_TEXTURED;
  expect(drawProgram(p, 0, material)).toBe(PROGRAM.jelly);
  expect(drawProgram(p, 0, { ...material, id: "core:coelacanth/coelacanth" })).toBe(PROGRAM.surfaceWhole);
  expect(tierPrograms(high)).toContain(PROGRAM.jelly);
  expect(PROGRAMS.jelly!(high, "rgba").fragment).toContain("if (fHaze.z >= 0.0) cover *= 1.0-smoothstep");
  expect(tierPrograms(tierOf("lowpoly"))).not.toContain(PROGRAM.jelly);
  expect(PROGRAMS.jelly!(high, "rgba").fragment).toContain("cover = clamp(mix(");
  expect(PROGRAMS.surfaceWhole!(high, "rgba").fragment).not.toContain("meridian");
});

test("a short blue arc reaches the swimmer and fades at the contact point", () => {
  const bell = [0, .8, 0] as const, swimmer = [1, 1, 0] as const;
  const strokes = (age: number) => {
    const rows: unknown[][] = [];
    stingLight((...args) => rows.push(args), 2, bell, swimmer, age);
    return rows;
  };
  expect(strokes(.05)[0]!.slice(0, 2)).toEqual([bell, swimmer]);
  expect(strokes(.05)[0]![6]).toBe(0x145aff);
  expect(strokes(.05)[1]![3]).toBe(12);
  expect(strokes(.05)[2]![3]).toBe(12);
  expect(strokes(.54)[0]![0]).toBe(bell);
  expect(strokes(1.5).every(s => s[0] === swimmer)).toBe(true);
  expect(strokes(2.5)).toHaveLength(0);
});

test("a jolt bends the swimmer and the current follows the moving hands", () => {
  const p = new Pose(HUMAN.bones), s = new Solved(HUMAN.bones), shock = new Shock();
  shock.contract(p);
  expect(Math.abs(p.rot[B_CHEST*4]!)).toBeGreaterThan(.05);
  solve(HUMAN, p, s);
  expect(s.pos[B_HAND_L*3 + 1]!).toBeGreaterThan(HUMAN.rest[B_HAND_L*3 + 1]! + .05);
  shock.follow(s, 4, 3, 2, Math.PI / 2);
  expect(shock.points[3]![0]).toBeCloseTo(4 + s.pos[B_HAND_L*3 + 2]!);
  const x = shock.points[3]![0]!;
  shock.follow(s, 7, 3, 2, Math.PI / 2);
  expect(shock.points[3]![0]).toBeCloseTo(x+3);
  const ends: unknown[] = [];
  shock.draw((_, end) => ends.push(end));
  expect(ends).toContain(shock.points[3]);
});

test("breath uses the late shader, including on low poly", () => {
  const lights = new WyvernLight(), packet = new FramePacket();
  const draws: number[][] = [];
  lights.count = 2;
  lights.draw({
    cam: { depth: () => 0, passesOf: () => 3 }, packet,
    put: { drawDetails: (...args: number[]) => draws.push(args) },
  } as unknown as Frame);
  expect(draws).toEqual([[0, 2, DRAW_BLEND | DRAW_EMISSIVE, 3]]);
  expect(detailProgram(DRAW_DETAILS | draws[0]![2]!)).toBe(PROGRAM.wyvern);
  expect(detailProgram(DRAW_DETAILS | DRAW_BLEND)).toBe(PROGRAM.details);
  const high = tierOf("high"), low = tierOf("lowpoly");
  const shader = LATE.wyvern;
  try {
    LATE.wyvern = null;
    expect(tierPrograms(high)).not.toContain(PROGRAM.wyvern);
    expect(tierPrograms(low)).not.toContain(PROGRAM.wyvern);
  } finally {
    LATE.wyvern = shader;
  }
  for (const tier of [high, low]) {
    expect(tierPrograms(tier)).toContain(PROGRAM.wyvern);
    expect(PROGRAMS.details!(tier, "rgba").fragment).not.toContain("wyvernLight");
    const text = PROGRAMS.wyvern!(tier, "rgba", false, true);
    expect(text.fragment).toContain("wyvernLight");
    expect(text.defines.includes("LIGHT_TARGET")).toBe(tier === high);
    expect(text.fragment).toContain("uFrom");
    expect(text.samplers).toEqual({});
  }
});

test("low-poly meshes support phase and transfer cuts without material samplers", () => {
  const low = TIERS[0]!;
  expect(["flat", "terrain"].map((name) => PROGRAMS[name]!(low, "rgba")).map((p) => [p.vertex, p.fragment, p.defines])).toEqual([
    // A mesh's flat fragment is the ground's with the shimmer of a body worth walking to (shimmer-glsl.ts) and a body digitizing (digitize.ts).
    // It clips a cut tree too (fell-cut.ts), which the ground's does not.
    [tekPhaseVertex(FLAT_MESH_VERTEX), digitFragment(tekPhaseFragment(flatRoadBeams(FLAT_BODY_FRAGMENT))), "#define ROAD_LIGHT_CARS 1\n#define TRANSFER_CUT\n#define FELL_CUT\n"],
    [FLAT_TERRAIN_VERTEX, flatRoadBeams(FLAT_FRAGMENT), "#define ROAD_LIGHT_CARS 1\n"],
  ]);
  const field = PROGRAMS.flat!(low, "rgba");
  expect(field.fragment).toContain("phaseEdge < 0.0");
  expect(field.fragment).not.toContain("tekSpanLight");
  expect(field.samplers).not.toHaveProperty("uTexgen");
});

/** `text` as the preprocessor leaves it with `defines`: the lines of each #ifdef or #ifndef branch not taken left out, an #if kept. */
function kept(text: string, defines: string): string {
  const named = new Set([...defines.matchAll(/^#define (\w+)/gm)].map((m) => m[1]!).concat([...text.matchAll(/^#define (\w+)/gm)].map((m) => m[1]!)));
  const open: boolean[] = [], lines: string[] = [];
  for (const line of text.split("\n")) {
    const word = line.trim();
    if (word.startsWith("#ifdef ")) open.push(named.has(word.slice(7).trim()));
    else if (word.startsWith("#ifndef ")) open.push(!named.has(word.slice(8).trim()));
    else if (word.startsWith("#if ")) open.push(true);
    else if (word === "#else") open.push(!open.pop()!);
    else if (word === "#endif") open.pop();
    else if (open.every((k) => k)) lines.push(line);
  }
  return lines.join("\n");
}

test("a field takes its gradient before clipping, even through lighting helpers", () => {
  const { fragment, defines } = PROGRAMS.surface!(tierOf("high"), "bc");
  expect(defines).toContain("#define FIELD_LINE");
  expect(kept(fragment, defines)).toContain("fieldSees(vRel);");
  expect(lateGradient(defines + fragment)).toBeUndefined();
  const late = `
    void fieldSees() { float width = fwidth(gl_FragCoord.x); }
    void light() { fieldSees(); }
    void fade() { if (gl_FragCoord.y < 1.0) discard; }
    void main() { fade(); light(); }
  `;
  expect(lateGradient(late)).toContain("main.light.fieldSees.fwidth");
});

test("bloom rejects nonfinite samples before adding their brightness", () => {
  const down = PROGRAMS.bloomDown!(tierOf("high"), "rgba").fragment;
  expect(down).toContain("vec3 bright(vec3 c) {\n  if (any(isnan(c)) || any(isinf(c))) return vec3(0.0);");
});

test("only fading city draws drop pixels in the far range", () => {
  const detail = ["FACADE", "STREET_FINISH", "WORLD_EDGES", "WORLD_EDGE_LINE", "WORLD_ROAD", "GROUND_ROAD"];
  for (const tier of TIERS.filter((t) => t.lit && t.split > 0)) {
    const flat = PROGRAMS.flat!(tier, "rgba"), far = PROGRAMS.flatFar!(tier, "rgba"), city = PROGRAMS.cityFar!(tier, "rgba");
    const fade = PROGRAMS.cityFade!(tier, "rgba");
    expect(tierPrograms(tier)).toContain(PROGRAM.cityFade);
    expect(fade.vertex).toBe(city.vertex);
    expect(fade.vertex).not.toContain("uBones");
    expect(fade.vertex).not.toContain("uPieces");
    expect(kept(fade.fragment, fade.defines)).toContain("fadeOut();");
    for (const [name, p] of Object.entries({ far, city, fade, terrainFar: PROGRAMS.terrainFar!(tier, "rgba"), terrainWindowFar: PROGRAMS.terrainWindowFar!(tier, "rgba") })) {
      expect([p.defines.includes("#define FAR_LOOK\n"), detail.filter((d) => p.defines.includes(`#define ${d}\n`))], `${tier.name} ${name}`).toEqual([true, []]);
    }
    // The near programs fade into it; a far one keeps a piece's tek where it may draw one, the far city's none.
    expect([flat.defines.includes("#define LOOK_FADE\n"), PROGRAMS.terrain!(tier, "rgba").defines.includes("#define LOOK_FADE\n")]).toEqual([true, true]);
    expect([far.defines.includes("#define WORLD_WEATHER\n"), city.defines.includes("#define WORLD_WEATHER\n")]).toEqual([tier.finish === "full", false]);
    expect([kept(far.fragment, far.defines).includes("discard"), kept(city.fragment, city.defines).includes("discard")], tier.name).toEqual([true, false]);
    expect(city.fragment).not.toContain("tekFront(");
    expect(city.fragment).not.toContain("digitAt(");
  }
  // Off for a bench's before and after: the far range as it was.
  const off = { ...tierOf("high"), farLook: false as const };
  expect(tierPrograms(off)).not.toContain(PROGRAM.cityFade);
  expect([PROGRAMS.flat!(off, "rgba").defines.includes("LOOK"), PROGRAMS.cityFar!(off, "rgba").defines.includes("LOOK"), tierPrograms(off).includes(PROGRAM.terrainFar!)]).toEqual([false, false, false]);
});

test("each declared sampler reads a unit of its own", () => {
  for (const tier of TIERS) {
    for (const format of TEXTURE_FORMATS) {
      for (const make of Object.values(PROGRAMS)) {
        const p = make(tier, format);
        const declared = [...(p.vertex + p.fragment).matchAll(/uniform\s+(?:\w+\s+)?\w*sampler\w+\s+([^;]+);/g)].flatMap((m) => m[1]!.split(",").map((s) => s.trim()));
        expect(Object.keys(p.samplers).sort()).toEqual([...new Set(declared)].sort());
        expect(new Set(Object.values(p.samplers)).size).toBe(Object.keys(p.samplers).length);
      }
    }
  }
  // The material's five maps and the rest each have a unit, the layer and the details atlas after them, which only the
  // details program reads and which is free outside its draws, where the finish's passes, after every draw, read their
  // sources (post.ts); and the sky's openness, the facades' five, what stands overhead and the walls' weathering masks
  // past the sixteen: no program's fragment text reads more than the sixteen it may, the flat program on a tier that
  // draws facades reading fifteen there and three more in its vertex text, the pieces' states (pieces.ts) the third.
  const units = [UNIT.palette, UNIT.heights, UNIT.tint, UNIT.bones, ...[0, 1, 2, 3, 4].map((r) => UNIT.maps + r), UNIT.shadow, UNIT.sky, UNIT.windowHeights, UNIT.windowTint, UNIT.atlas, UNIT.layer, UNIT.details, UNIT.open];
  expect([new Set(units).size, Math.max(...units)]).toEqual([17, 16]);
  expect([UNIT.open, UNIT.facade, UNIT.road, UNIT.street, UNIT.roof]).toEqual([16, 17, 22, 23, 24]);
  expect(Math.max(...TIERS.flatMap((tier) => Object.values(PROGRAMS).map((make) => Object.keys(make(tier, "bc").samplers).length)))).toBe(18);
  // The pieces' states are read by vertex texts alone, so a fragment text's sixteen are as they were.
  for (const tier of TIERS) for (const make of Object.values(PROGRAMS)) expect(make(tier, "bc").fragment).not.toContain("uPieces");
  const fragmentReads = (p: ProgramText): number => Object.keys(p.samplers).filter((name) => new RegExp(`uniform\\s+(?:\\w+\\s+)?\\w*sampler\\w+\\s+[^;]*\\b${name}\\b`).test(p.fragment)).length;
  expect(Math.max(...TIERS.flatMap((tier) => Object.values(PROGRAMS).map((make) => fragmentReads(make(tier, "bc")))))).toBe(15);
  expect(Object.entries(PROGRAMS).filter(([, make]) => Object.values(make(TIERS[1]!, "bc").samplers).includes(UNIT.details)).map(([name]) => name)).toEqual(["details", "bloomDown", "bloomUp", "finish", "farUp"]);
});

test("the frame block: each value inside its slot, a GLSL slot for every four floats, and the packet's views of it", () => {
  // Three numbers start a slot, two fit in its first three lanes, and one is anywhere in it.
  for (const at of [FRAME.sun, FRAME.sunColor, FRAME.moon, FRAME.moonColor, FRAME.skyAbove, FRAME.skyBelow, FRAME.cloudSun, FRAME.skySide, FRAME.skySun]) expect(at % 4).toBe(0);
  for (const at of [FRAME.ends, FRAME.clouds, FRAME.clouds + 2]) expect(at % 4).toBeLessThanOrEqual(2);
  const [slots, spheres, cascades, after] = [/highp vec4 (f[^;]+);/, /highp vec4 fSpheres\[(\d+)\]/, /highp mat4 fCascades\[(\d+)\]/, /fCascades\[\d+\];\s+highp vec4 (f[^;]+);/].map((re) => FRAME_BLOCK.match(re)![1]!);
  expect(slots.split(",").length * 4).toBe(FRAME.spheres);
  expect([Number(spheres), Number(cascades)]).toEqual([MAX_CASCADES, MAX_CASCADES]);
  expect([FRAME.spheres + MAX_CASCADES * 4, FRAME.cascades + MAX_CASCADES * 16, FRAME.skySide + after.split(",").length * 4]).toEqual([FRAME.cascades, FRAME.skySide, FRAME.contact]);
  // Each body takes two contact slots before the obelisk lenses (contact.ts).
  expect([Number(FRAME_BLOCK.match(/highp vec4 fContact\[(\d+)\]/)![1]), FRAME.contact + MAX_CONTACTS * 8]).toEqual([MAX_CONTACTS * 2, FRAME.eyes]);
  expect(Math.max(...Object.values(FRAME))).toBeLessThan(FRAME_FLOATS);

  expect(FRAME_BLOCK).toContain("highp vec4 fEyes[12]");
  expect(FRAME.eyes + 12 * 4).toBe(FRAME.reflection);
  expect([FRAME.reflection + 4, FRAME.previousReflection + 4, FRAME.streetLook + 4, FRAME.tireContacts + 4*MAX_TIRE_CONTACTS]).toEqual([FRAME.previousReflection, FRAME.streetLook, FRAME.tireContacts, FRAME.exhaustPhase]);
  expect(FRAME.exhaustPhase + 4).toBe(WATER_BOUNDS);
  expect(WATER_MARKS + 8 * MAX_WATER_MARKS).toBe(WATER_PATHS);
  // The supply drops' casts, a visor's optic, the made materials and the orb's screen are the block's last lanes
  // (supply-sky.ts, post.ts opticFrame, texgen/slots.ts, orb.ts writeOrb), then the terrain window's corner (terrain.ts)
  // and the lights from fire (fire-lights.ts), the hot air's lane (mirage.ts), the fields' and the dry shells' (passes/fields.ts), the
  // things meeting water (water-rings.ts), the cars' lights on the road and the far look's band (scene.ts lookFrame).
  expect([WATER_PATHS + 4 * MAX_WATER_MARKS, ROOF_AT + 4, CAST_AT + 4, LAMP_AT + 8 + 16 + 4, GLASS_AT + 4, SHORE_AT + 4, DROPS_AT + 4 * DROP_LANES, OPTIC_AT + 8, MADE_AT + 8 * MATERIAL_RECIPES.length, ORB_AT + 4 * ORB_LANES, WINDOW_AT + 4, FIRES_AT + 8 * FIRE_LIGHTS, MIRAGE_AT + 4, FIELDS_AT + 4 * FIELD_LANES, DRY_AT + 4 * DRY_LANES, WATER_HITS_AT + 4 * WATER_HIT_LANES * MAX_WATER_HITS, ROAD_LIGHT_AT + 4 + 4 * ROAD_LIGHT_LANES * ROAD_LIGHT_CARS, FAR_LOOK_AT + 4]).toEqual([ROOF_AT, CAST_AT, LAMP_AT, GLASS_AT, SHORE_AT, DROPS_AT, OPTIC_AT, MADE_AT, ORB_AT, WINDOW_AT, FIRES_AT, MIRAGE_AT, FIELDS_AT, DRY_AT, WATER_HIT_COUNT, ROAD_LIGHT_AT, FAR_LOOK_AT, FRAME_FLOATS]);
  expect(FRAME_BLOCK).toContain(`highp vec4 fDrops[${DROP_LANES}]`);
  expect(FRAME_BLOCK).toContain("highp vec4 fRoof, fCast, fLamp, fLampColor;\n  highp mat4 fLampShadow;\n  highp vec4 fLampWay, fGlass;\n  highp vec4 fShore;\n  highp vec4 fDrops[11];\n  highp vec4 fOptic, fPhosphor;\n  highp vec4 fMade[" + MATERIAL_RECIPES.length * 2 + "];\n  highp vec4 fOrb[" + ORB_LANES + "];\n  highp vec4 fWindow;\n  highp vec4 fFires[" + FIRE_LIGHTS * 2 + "];\n  highp vec4 fMirage;\n  highp vec4 fFields[" + FIELD_LANES + "];\n  highp vec4 fDry[" + DRY_LANES + "];\n  highp vec4 fHits, fWaterHits[" + MAX_WATER_HITS * WATER_HIT_LANES + "];\n  highp vec4 fRoadCount, fRoadLights[" + ROAD_LIGHT_LANES * ROAD_LIGHT_CARS + "];\n  highp vec4 fFarLook;\n};");
  expect(FRAME_BLOCK).toContain(`fWaterMarks[${2 * MAX_WATER_MARKS}]`);
  const p = new FramePacket();
  p.split = 384;
  p.cascades[0] = 2;
  p.spheres[3] = 64;
  expect([p.frame[FRAME.split], p.frame[FRAME.cascades], p.frame[FRAME.spheres + 3], p.cascades.length, p.spheres.length]).toEqual([384, 2, 64, 64, 16]);
  // A frame starts with no far draw fading, no casters and no cascade drawn.
  p.drawCount = 3;
  p.drawFade[2] = 2048;
  [p.casterCount, p.casterDropped, p.cascadeCount, p.cascadesDrawn] = [5, 1, 2, 3];
  p.beginFrame();
  expect([p.drawFade[2], p.casterCount, p.casterDropped, p.cascadeCount, p.cascadesDrawn, p.split]).toEqual([0, 0, 0, 0, 0, 384]);
});

/** Floats a vertex text writes for each vertex: gl_Position and its outputs. */
const outputs = (vertex: string): number => {
  const size: Record<string, number> = { float: 1, int: 1, vec2: 2, vec3: 3, vec4: 4, mat3: 9 };
  return 4 + [...vertex.matchAll(/^(?:flat )?out (?:highp )?(\w+) ([^;]+);/gm)].reduce((sum, m) => sum + size[m[1]!]! * m[2]!.split(",").length, 0);
};

test("leaf sprays use the ordinary cutout and keep their light on both faces", () => {
  const tier = tierOf("high"), p = new FramePacket();
  const material = { flags: MATERIAL_CUTOUT | MATERIAL_TWO_SIDED | MATERIAL_SPRAY, mask: -1, mask2: -1 } as PackMaterial;
  p.drawFlags[0] = texturedFlags(material.flags);
  expect(p.drawFlags[0]).toBe(DRAW_TEXTURED | DRAW_TWO_SIDED | DRAW_CUTOUT);
  expect(drawProgram(p, 0, material)).toBe(PROGRAM.surfaceUndyed);
  const f = PROGRAMS.surfaceUndyed!(tier, "rgba").fragment;
  expect(f).toContain("handDrops() || swapDrops()");
  expect(f).toContain("sunShadow(vRel");
  expect(f).toContain("base.a - uCutoff");
  expect(f).toContain("gl_FrontFacing || uSpray > 0.0 ? n : -n");
  expect(f).toContain("gl_FrontFacing || uSpray > 0.0 ? vNormal : -vNormal");
  p.drawFell.fill(1);
  expect(drawProgram(p, 0, material)).toBe(PROGRAM.surfaceFell);
});

test("textured meshes pick dye and clipping programs for the draw", () => {
  const p = new FramePacket();
  p.split = 384;
  const draw = (flags: number, hand = 0, layer = 0, fade = 0): number => {
    const d = p.drawCount++;
    [p.drawFlags[d], p.drawHand[d], p.drawLayer[d], p.drawFade[d]] = [flags, hand, layer, fade];
    return d;
  };
  const masks = (mask: number, mask2: number): PackMaterial => ({ mask, mask2 }) as PackMaterial;
  const [none, one, second] = [masks(-1, -1), masks(3, -1), masks(-1, 4)];
  expect([
    drawProgram(p, draw(DRAW_TEXTURED), none),
    drawProgram(p, draw(DRAW_TEXTURED | DRAW_CUTOUT), none),
    drawProgram(p, draw(DRAW_TEXTURED, HAND_FAR), none),
    drawProgram(p, draw(DRAW_TEXTURED | DRAW_BLEND), one),
    drawProgram(p, draw(DRAW_TEXTURED, HAND_NEAR), second),
    drawProgram(p, draw(DRAW_TEXTURED, 0, 5), none),
  ].map(named)).toEqual(["surfaceUndyedWhole", "surfaceUndyed", "surfaceUndyed", "surfaceWhole", "surface", "surfaceLayer"]);
  expect([draw(DRAW_PULLED, 0, 0, 900), draw(0, 0, 0, 900), draw(0, HAND_NEAR), draw(DRAW_WATER | DRAW_BLEND), draw(DRAW_BLEND), draw(0)].map((d) => named(drawProgram(p, d, undefined)))).toEqual(["pulled", "far", "far", "water", "seeThrough", "flat"]);
  const traveller = draw(DRAW_TEXTURED | DRAW_SKINNED);
  expect(named(drawProgram(p, traveller, none))).toBe("surfaceUndyedWhole");
  p.drawOffset[traveller * 3 + 1] = 1;
  expect(named(drawProgram(p, traveller, none))).toBe("surfaceUndyed");
  p.split = 0;
  expect(named(drawProgram(p, draw(DRAW_BLEND), undefined))).toBe("flat");

  p.frame[WATER_MARK_COUNT] = 1;
  expect(named(drawProgram(p, draw(DRAW_WATER | DRAW_BLEND), undefined))).toBe("waterWake");
  // A hit alone draws with the wakes' program too.
  p.frame[WATER_MARK_COUNT] = 0;
  p.frame[WATER_HIT_COUNT] = 1;
  expect(named(drawProgram(p, draw(DRAW_WATER | DRAW_BLEND), undefined))).toBe("waterWake");
  // Whole meshes skip the hand-over distance and the transfer height.
  const tier = TIERS[2]!;
  const [any, undyed, whole] = [PROGRAMS.surface!(tier, "astc"), PROGRAMS.surfaceUndyed!(tier, "astc"), PROGRAMS.surfaceUndyedWhole!(tier, "astc")];
  expect([any, PROGRAMS.surfaceWhole!(tier, "astc"), undyed, whole].map((t) => outputs(t.vertex))).toEqual([44, 42, 26, 24]);
  // The variants that drop fragments drop a transfer's cut and a digitizing body's gone cells too (digitize.ts); the whole ones drop none.
  expect([any, undyed, whole].map((t) => [t.fragment.split("discard").length - 1, t.fragment.split("texture(uMask").length - 1])).toEqual([[4, 2], [4, 0], [0, 0]]);
  expect(whole.fragment).toContain("vec3 albedo = base.rgb * uTint;");
  expect(whole.fragment).toContain("float paint = 0.0;");
  expect(whole.fragment).toContain("mix(radiance,mirror*open*own,coat)");
});

test("the programs that draw prints are a lit tier's once a print's array is made", () => {
  const was = LATE.prints;
  try {
    LATE.prints = false;
    expect(tierPrograms(tierOf("high")).map(named).filter((n) => n.startsWith("surfacePrinted"))).toEqual([]);
    LATE.prints = true;
    expect(tierPrograms(tierOf("high")).map(named).filter((n) => n.startsWith("surfacePrinted"))).toEqual(["surfacePrinted", "surfacePrintedCut", "surfacePrintedLayer"]);
    expect(tierPrograms(tierOf("lowpoly")).map(named).filter((n) => n.startsWith("surfacePrinted"))).toEqual([]);
  } finally {
    LATE.prints = was;
  }
});

test("a tier's programs are every one its frames may draw with, each once, the same down the governor's steps", () => {
  for (const base of TIERS) {
    for (const touch of [false, true]) {
      const tier = forTouch(base, touch);
      const names = tierPrograms(tier).map(named);
      expect(new Set(names).size).toBe(names.length);
      if (!tier.lit) expect(names).toEqual(["flat", "terrain", "terrainWindow", "far", "pulled", "sky", "details", "skyline", "signal", "fire", "orb", "screens", ...(LATE.field ? ["field"] : []), "wyvern"]);
      // The programs that draw prints are a tier's once a print's array has been made (LATE.prints), the hot air's where its
      // finish reads it, water thrown up as meshes where the tier draws them, on lit desktop tiers, and a field's
      // shell once its late texts have come; the far range's picture put under the near where the finish reads the scene;
      // and a cut tree's lit program once its late text has come (fell-late.ts).
      else expect(names).toEqual(Object.keys(PROGRAMS).filter((n) => (tier.post !== null || !["bloomDown", "bloomUp", "finish", "farUp"].includes(n)) && (n !== "mirage" || tier.post?.mirage === true) && (!n.startsWith("surfacePrinted") || LATE.prints) && (n !== "splash" || (LATE.splash !== null && tier.splashMeshes > 0)) && (n !== "field" || LATE.field !== null) && (n !== "surfaceFell" || LATE.fell !== null)));
      const texts = new Set(names.map((n) => JSON.stringify(PROGRAMS[n]!(tier, "astc"))));
      expect(texts.size).toBe(names.length);
    }
  }
});

// The words GLSL ES 3.00 keeps for itself and gives no meaning (its specification, 3.9 Keywords, "reserved for future
// use"), and the words it uses. A text that names a value with one of either compiles nowhere, and nothing but a GPU
// says so: the sky's text once named a strike `cast`, and every frame on a real card was black while the software
// renderer's twin drew it; the shaft's once named a value `flat`, which the cost probe's compile caught.
const RESERVED = "attribute varying coherent volatile restrict readonly writeonly resource atomic_uint noperspective patch sample subroutine common partition active asm class union enum typedef template this goto inline noinline public static extern external interface long short double half fixed unsigned superp input output hvec2 hvec3 hvec4 dvec2 dvec3 dvec4 fvec2 fvec3 fvec4 sampler3DRect filter sizeof cast namespace using".split(" ");
const TYPES = "float int uint bool void vec2 vec3 vec4 ivec2 ivec3 ivec4 uvec2 uvec3 uvec4 bvec2 bvec3 bvec4 mat2 mat3 mat4 mat2x2 mat2x3 mat2x4 mat3x2 mat3x3 mat3x4 mat4x2 mat4x3 mat4x4 sampler2D sampler3D samplerCube sampler2DShadow samplerCubeShadow sampler2DArray sampler2DArrayShadow isampler2D isampler3D isamplerCube isampler2DArray usampler2D usampler3D usamplerCube usampler2DArray".split(" ");
const KEYWORDS = [...TYPES, ..."const uniform layout centroid flat smooth break continue do for while switch case default if else in out inout true false invariant discard return lowp mediump highp precision struct".split(" ")];

/** The names a text declares: after a type, each name of the declaration, to its semicolon, brace or closing bracket. */
function declared(code: string): string[] {
  const out: string[] = [];
  const type = new RegExp(`\\b(?:${TYPES.join("|")})\\s+([A-Za-z_]\\w*)`, "g");
  for (const m of code.matchAll(type)) {
    out.push(m[1]!);
    // What follows in the same declaration: `float a = f(x, y), b, c;` names b and c, and not x or y.
    let depth = 0;
    for (let i = m.index! + m[0].length; i < code.length; i++) {
      const ch = code[i]!;
      if (ch === "(" || ch === "[") depth++;
      else if (ch === ")" || ch === "]") {
        if (depth-- === 0) break;
      } else if (ch === ";" || ch === "{") break;
      else if (ch === "," && depth === 0) {
        const next = /^\s*([A-Za-z_]\w*)\s*(?=[=,;[])/.exec(code.slice(i + 1));
        if (next) out.push(next[1]!);
      }
    }
  }
  return out;
}

test("no program names a value with a word GLSL keeps for itself or uses", () => {
  const reserved = new Set(RESERVED);
  const taken = new Set([...RESERVED, ...KEYWORDS]);
  expect(declared("float a = f(x, y), flat = 2.0, c; vec3 n = v, cast; void main(vec4 sample, float ok) {")).toEqual(["a", "flat", "c", "n", "cast", "main", "sample", "ok"]);
  const found = new Set<string>();
  for (const tier of TIERS) {
    for (const format of TEXTURE_FORMATS) {
      for (const [name, make] of Object.entries(PROGRAMS)) {
        const p = make(tier, format);
        for (const [stage, text] of [["vertex", p.vertex], ["fragment", p.fragment]] as const) {
          const code = text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
          for (const m of code.matchAll(/[A-Za-z_]\w*/g)) if (reserved.has(m[0])) found.add(`${name} ${stage}: ${m[0]}`);
          for (const d of declared(code)) if (taken.has(d)) found.add(`${name} ${stage}: ${d} is declared`);
        }
      }
    }
  }
  expect([...found]).toEqual([]);
});

test("eel charge follows the bent spine and stops at the water and draw limits", () => {
  const current = new EelCurrent(), remote = new RemoteSample(), solved = new Solved(7);
  remote.count = 1;
  remote.kind[0] = 1;
  remote.colors[5] = 1;
  const names = ["head", "spine_1", "spine_4", "spine_7", "spine_10", "spine_13", "spine_16"];
  for (let i = 0; i < 7; i++) {
    solved.rot[4*i+3] = 1;
    solved.pos[3*i+2] = 1.24 - .45*i;
  }
  const actors = {
    creature: () => ({ rig: { names } }),
    drawnPlace(_id: number, _kind: number, place: Float64Array) { place.set([0, 1, 0, 0, 1]); return solved; },
  } as unknown as Characters;
  const cam = { x: 2, y: 1, z: 2 }, world = { hf: { waterAt: () => 5 } };
  const palette = new Uint8Array([0, 0, 0, 0, 84, 199, 255, 255]);
  const sample = (now: number, room = 54) => {
    const rows: number[][] = [];
    current.prepare({ remote, world, cam, now } as unknown as Frame, actors, 1, palette,
      (_, b, _r, shape, _phase, hot, _rim, power) => rows.push([shape, hot, power, ...b]), room);
    return rows;
  };
  const times = Array.from({ length: 15 }, (_, i) => i * 180);
  const pattern = () => times.map(t => sample(t).length);
  const first = pattern(), burst = times[first.findIndex(n => n > 6)]!;
  expect(first).toContain(6);
  expect(sample(burst).some(r => r[0] === 14 && r[1] === 0x54c7ff)).toBe(true);
  expect(sample(burst, 5)).toEqual([]);
  const rest = sample(burst, 6);
  expect(rest).toHaveLength(6);
  solved.pos[9] = .83;
  expect(sample(burst, 6)[2]![3]! - rest[2]![3]!).toBeCloseTo(.83);
  remote.id[0] = 13;
  expect(pattern()).not.toEqual(first);
  for (const cue of [CUE_DEAD, CUE_OUT]) {
    remote.cue[0] = cue;
    expect(sample(burst)).toEqual([]);
  }
  remote.cue[0] = 0;
  cam.y = 6;
  expect(sample(burst)).toEqual([]);
});
