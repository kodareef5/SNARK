// Small details (client/core/details/): the sheets and the pack built from them, what a client reads as an occasion from
// the bodies it sees, that every client makes the same particles of a cue, and what each tier keeps within its budget.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CORE_CONTENT } from "../../content/core.ts";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { Assets } from "../../client/core/assets/assets.ts";
import { DETAILS_CODE, Details } from "../../client/core/details/details.ts";
import { GROUND_GRASS, GROUND_SAND, GROUND_STONE, GROUND_WATER, dustColour, groundAt } from "../../client/core/details/ground.ts";
import { Occasions } from "../../client/core/occasions.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { Characters } from "../../client/core/render/characters.ts";
import { detailKeeps, shapeOf } from "../../client/core/render/detailtext.ts";
import { DETAIL, DETAIL_FLOATS, DETAIL_PUFF, DRAW_BLEND, DRAW_CUTOUT, DRAW_DETAILS, FramePacket } from "../../client/core/render/packet.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { WaterHitRing } from "../../client/core/water-hits.ts";
import { WaterHits } from "../../client/core/water-bodies.ts";
import { Splashes } from "../../client/core/render/splashes.ts";
import { AnimState, CUE_HELD, CUE_LAND, CUE_TAKEOFF, CUE_TORPOR, LAYER_FLINCH } from "../../shared/anim/pose.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { hashBytes } from "../../shared/hash.ts";
import { atlasBytes, CELL, CELL_GB, CELL_INDEX, CELL_RA, mipOffset, OCCASIONS, effectOf, type Occasion } from "../../shared/pack/details.ts";
import { detailsAtlas, parsePack } from "../../shared/pack/pack.ts";
import { defaultPalette } from "../../shared/pack/palette.ts";
import { splitPack } from "../../tools/pack/split.ts";
import { buildPack } from "../../tools/pack/write.ts";
import { MODE_SWIM, MODE_FLYER } from "../../shared/sim/character.ts";
import { GEAR_COUNT } from "../../shared/sim/entities.ts";
import { ACT_SWING, HOLD_TOOL } from "../../shared/sim/weapon.ts";
import { buildProvingHeightfield } from "../../shared/world/proving.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { detailInputs } from "../../tools/pack/details.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { corePack } from "../fixtures/pack.ts";
import { provingView } from "../../tools/snap.ts";
import { playDetails } from "../../tools/snap/details.ts";

const reg = compileContent(CORE_CONTENT).registry!;
const DODO = reg.index.get("core:dodo")!;
const SURVIVOR = reg.index.get("core:survivor")!;
const hf = buildProvingHeightfield();
const pack = corePack();
const characters = new Characters(reg, pack, new Assets(reg, pack));
const animOf = (kind: number) => characters.creature(kind);
/** A grassy spot beyond the plaza. */
const [X, Z] = [256, 362];

test("the boot pack restores every RGBA mip without changing the cached wire bytes", () => {
  const atlas = Uint8Array.from({ length: atlasBytes(CELL) }, (_, i) => (i * 17 + (i >>> 7)) & 255);
  const header = { atlas: { offset: 0, side: CELL }, pictures: [], effects: [], sheets: [], inputs: "" };
  const whole = buildPack([], defaultPalette(), [], [], { header, atlas });
  const boot = splitPack(whole, "test").files[0]!.bytes;
  const wire = Buffer.from(boot), hash = hashBytes(wire);
  for (const file of [whole, wire, wire]) {
    const parsed = parsePack(file);
    expect(parsed.header.details!.atlas.planar).toBeUndefined();
    expect(Buffer.compare(detailsAtlas(parsed), atlas)).toBe(0);
  }
  expect(hashBytes(wire)).toBe(hash);
});

artTest("the details pack is as new as the sheets and pictures it is made from", () => {
  const built = parsePack(new Uint8Array(readFileSync(join(SOURCE, "core/details/details.snpk"))));
  expect(built.header.details?.inputs).toBe(detailInputs());
  // The core pack carries it, and the dodo answers every occasion its sheet names.
  const d = pack.header.details!;
  expect(d.sheets.find((s) => s.owner === "core:dodo") && Object.keys(d.sheets.find((s) => s.owner === "core:dodo")!.cues).sort()).toEqual(["death", "down", "land", "peck", "splash", "step", "struck", "thrown", "up"]);
  expect(d.atlas.side).toBeLessThanOrEqual(512);
});

artTest("the splinter and leaf keep their own coverage in the dust cells", () => {
  const header = pack.header.details!, side = header.atlas.side, bytes = detailsAtlas(pack);
  const cell = (name: string) => header.pictures.find(p => p.id === `core:details/${name}`)!.cell;
  for (const [card, dust] of [["splinter", "dust_1"], ["leaf", "dust_2"]] as const) {
    const picture = cell(card), base = cell(dust), slot = picture & CELL_INDEX;
    expect(picture & CELL_GB).toBe(CELL_GB);
    expect(base).toBe(slot | CELL_RA);
    const mip = 2, n = CELL >> mip, span = side >> mip, across = side / CELL;
    const offset = mipOffset(side, mip) + 4 * n * (slot % across + Math.floor(slot / across) * span);
    let solid = 0, soft = 0;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const at = offset + (y * span + x) * 4;
      if (bytes[at + 2]! > 224 && bytes[at + 1]! > 100) solid++;
      if (bytes[at + 3]! > 50 && bytes[at + 2]! === 0) soft++;
    }
    expect(solid).toBeGreaterThan(n);
    expect(soft).toBeGreaterThan(0);
    expect(bytes[offset + 2]).toBe(0);
  }
});

test("an effect is read with its defaults, and a sheet that would draw wrong is refused with the field named", () => {
  const pictureOf = (n: string): number => (n === "a" ? 0 : -1);
  const e = effectOf("t:x/e", { pictures: ["a"], count: 3, shape: { ring: 0.3 }, flutter: { sway: 0.1, hz: 2 } }, pictureOf);
  expect([e.count, e.shape, e.radius, e.sway, e.swayHz, e.pass, e.face, e.reach]).toEqual([[3, 3], "ring", 0.3, 0.1, 2, "blend", "camera", 40]);
  expect(() => effectOf("t:x/e", { pictures: ["b"] }, pictureOf)).toThrow(/no picture "b"/);
  expect(() => effectOf("t:x/e", { pictures: ["a"], spin: 3 }, pictureOf)).toThrow(/no field "spin"/);
  expect(() => effectOf("t:x/e", { pictures: ["a"], life: [2, 1] }, pictureOf)).toThrow(/life is a number or \[least, most\]/);
  expect(() => effectOf("t:x/e", { pictures: ["a"], pass: "add" }, pictureOf)).toThrow(/pass is cutout or blend/);
});

/** A view of `birds` dodos standing on the grass, and one survivor, as a client samples them at `tick`. */
function sample(r: RemoteSample, tick: number, birds: { id: number; x: number; z: number; st: AnimState; y?: number }[], striker?: AnimState): void {
  r.count = 0;
  r.tick = tick;
  const put = (id: number, kind: number, x: number, y: number, z: number, st: AnimState): void => {
    const n = r.count++;
    [r.id[n], r.kind[n], r.x[n], r.y[n], r.z[n], r.yaw[n], r.flags[n]] = [id, kind, x, y, z, 0.3, st.grounded ? 1 : 0];
    r.colors.fill(0, n * 6, n * 6 + 6);
    r.gear.fill(0, n * GEAR_COUNT, (n + 1) * GEAR_COUNT);
    [r.span[n], r.grown[n], r.seat[n], r.hasLook[n]] = [0, 0, 0, 0];
    r.anim[n] = st.pack();
    r.cue[n] = (st.packCue() | (st.held ? CUE_HELD : 0)) >>> 0;
  };
  for (const b of birds) put(b.id, DODO, b.x, b.y ?? hf.heightAt(b.x, b.z), b.z, b.st);
  if (striker) put(9000, SURVIVOR, birds[0]!.x - 1.2, hf.heightAt(birds[0]!.x - 1.2, birds[0]!.z), birds[0]!.z, striker);
}

test("a client reads each occasion from what it already has of a body, once, and nothing from a body it has just seen", () => {
  const listens = new Uint16Array(reg.defs.length);
  listens[DODO] = (1 << OCCASIONS.length) - 1;
  const occ = new Occasions(reg.defs.map((_, k) => animOf(k)), listens, (o: Occasion) => 1 << OCCASIONS.indexOf(o));
  const r = new RemoteSample();
  const st = new AnimState();
  const bird = { id: 40, x: X, z: Z, st };
  const seen: string[] = [];
  const run = (tick: number, set: (s: AnimState) => void, striker?: AnimState): void => {
    st.unpack(0, 0);
    set(st);
    sample(r, tick, [bird], striker);
    occ.update(r, [], [], null, X, 2, Z - 3, tick * (1000 / TICK_RATE));
    for (const h of occ.happened) seen.push(`${h.occasion}@${h.tick}${h.fromX === h.fromX ? " from the side" : ""}`);
  };
  // Seen for the first time already landing: nothing.
  run(100, (s) => ((s.cue = CUE_LAND), (s.cueStart = 99)));
  run(101, (s) => ((s.cue = CUE_LAND), (s.cueStart = 99)));
  // Struck by the survivor beside it, whose swing began four ticks before.
  const swing = new AnimState();
  swing.setAction(ACT_SWING, HOLD_TOOL, 106);
  run(110, (s) => ((s.layer = LAYER_FLINCH), (s.layerStart = 110)), swing);
  run(111, (s) => ((s.layer = LAYER_FLINCH), (s.layerStart = 110)), swing);
  // Knocked out, and coming round.
  run(120, (s) => ((s.out = true), (s.cue = CUE_TORPOR), (s.cueStart = 119)));
  run(200, (s) => ((s.cue = CUE_TORPOR), (s.cueStart = 200)));
  // Held, then thrown fast through the air, then landing.
  run(300, (s) => (s.held = true));
  run(301, (s) => ((s.grounded = false), (s.speed = 8)));
  run(320, (s) => ((s.cue = CUE_LAND), (s.cueStart = 320)));
  // Into the water from the air: a splash is a plunge the water hits find, not an occasion read here.
  run(330, (s) => (s.grounded = false));
  run(331, (s) => (s.mode = MODE_SWIM));
  // Taking off; then knocked out in the air, it goes down only as it reaches the ground, once.
  // A take-off is a flyer's: a walker's jump cue reads as no occasion.
  run(340, (s) => ((s.cue = CUE_TAKEOFF), (s.cueStart = 340), (s.mode = MODE_FLYER)));
  run(350, (s) => (s.grounded = false));
  run(351, (s) => ((s.grounded = false), (s.out = true), (s.cue = CUE_TORPOR), (s.cueStart = 351)));
  run(380, (s) => ((s.out = true), (s.cue = CUE_LAND), (s.cueStart = 380)));
  expect(seen).toEqual(["struck@110 from the side", "down@119", "up@200", "thrown@301", "land@320", "take_off@340", "land@380"]);
});

/** A client's details, fed `frames` frames a sixtieth of a second apart from tick 1000, `set` saying each bird's state at each tick. */
function play(tier: string, birds: number, set: (s: AnimState, t: number, k: number) => void, frames: number, spacing = 1.4): { details: Details; p: FramePacket; most: number; fill: number; draws: number; cut: number } {
  const details = new Details(reg, pack.header.details, pack.palette, animOf);
  const p = new FramePacket();
  const cam = new Camera();
  [cam.x, cam.y, cam.z, cam.yaw, cam.pitch] = [X, hf.heightAt(X, Z) + 1.7, Z - 6, 0, -0.25];
  cam.update();
  p.tier = tierOf(tier);
  const r = new RemoteSample();
  const list = Array.from({ length: birds }, (_, k) => ({ id: 100 + k, x: X + (k % 10) * spacing - 6, z: Z + Math.floor(k / 10) * spacing, st: new AnimState() }));
  let [most, fill, draws, cut] = [0, 0, 0, 0];
  for (let f = 0; f < frames; f++) {
    const tick = 1000 + f * 0.5;
    list.forEach((b, k) => {
      b.st.unpack(0, 0);
      set(b.st, (tick - 1000) / TICK_RATE, k);
    });
    sample(r, tick, list);
    p.beginFrame();
    cut = details.frame(p, cam, r, [], [], null, hf, p.tier, tick * (1000 / TICK_RATE));
    most = Math.max(most, details.pool.count);
    fill = Math.max(fill, p.detailFill);
    draws = Math.max(draws, (cut > 0 ? 1 : 0) + (p.detailCount > cut ? 1 : 0));
  }
  return { details, p, most, fill, draws, cut };
}

/** Runs `gap` as before the details' code has come. */
function before<T>(gap: () => T): T {
  const code = DETAILS_CODE.late;
  DETAILS_CODE.late = null;
  try {
    return gap();
  } finally {
    DETAILS_CODE.late = code;
  }
}

artTest("details made before their code make and draw nothing, name effects the same, and are whole on the frame after it comes", () => {
  const whole = new Details(reg, pack.header.details, pack.palette, animOf);
  const details = before(() => new Details(reg, pack.header.details, pack.palette, animOf));
  const p = new FramePacket(), cam = new Camera(), y = hf.heightAt(X, Z);
  [cam.x, cam.y, cam.z, cam.yaw, cam.pitch] = [X, y + 1.7, Z - 6, 0, -0.25];
  cam.update();
  p.tier = tierOf("medium");
  const frame = (d: Details, ms: number): number => d.frame(p, cam, null, [], [], null, hf, p.tier, ms);
  const sparks = details.effectOf("core:details/blast_sparks");
  before(() => {
    p.detailCount = p.detailOwn = 5;
    expect([frame(details, 0), p.detailCount, p.detailOwn, p.detailFill, details.pool !== undefined]).toEqual([0, 0, 0, 0, false]);
    details.clash(X, y + 1, Z, 1);
    details.groundDust(1, X, y, Z, 0, 1, 8, 8);
    expect([details.burst(sparks, X, y + 1, Z, 0, 1, 0, 7, 1), details.nearer(100), frame(details, 16), p.detailCount]).toEqual([0, 0, 0, 0]);
    // An effect has the number it will have, so a caller that looked one up early is right later.
    const ids = (d: Details): (string | undefined)[] => Array.from({ length: 64 }, (_, i) => d.effectAt(i)?.id);
    expect([sparks >= 0, ids(details)]).toEqual([true, ids(whole)]);
  });
  // The same object is the whole class from its next frame: what is thrown then is what one made whole throws.
  const made = [details, whole].map((d) => {
    frame(d, 32);
    const count = d.burst(sparks, X, y + 1, Z, 0, 1, 0, 7, 1);
    frame(d, 48);
    return [count, d.pool.count, p.detailCount, hashBytes(new Uint8Array(p.details.buffer, 0, p.detailCount * DETAIL_FLOATS * 4))];
  });
  expect(made[0]![0]).toBeGreaterThan(0);
  expect(made[0]).toEqual(made[1]!);
});

artTest("a plunge found before the details' code came is not splashed when it comes, and the next one is", () => {
  const details = before(() => new Details(reg, pack.header.details, pack.palette, animOf)), ring = new WaterHitRing();
  details.hits = ring;
  let [x, z] = [172, 250];
  for (let zz = 256; zz < 300; zz++) for (let xx = 140; xx < 200; xx++) if (hf.heightAt(xx, zz) < hf.waterAt(xx, zz) - 0.6 && hf.heightAt(xx + 3, zz) > hf.waterAt(xx + 3, zz)) [x, z] = [xx, zz - 6];
  const sea = hf.waterAt(x, z), p = new FramePacket(), cam = new Camera(), r = new RemoteSample(), st = new AnimState();
  [cam.x, cam.y, cam.z, cam.yaw, cam.pitch] = [x, sea + 1.7, z - 5, 0, -0.3];
  cam.update();
  p.tier = tierOf("medium");
  const plunge = (tick: number) => ring.push("plunge", x, z, sea, tick * (1000 / TICK_RATE), tick, 1, 4, 0, 0, 40, DODO);
  /** The most particles alive over ten frames from `tick`, a dodo swimming at the place. */
  const play = (tick: number): number => {
    let most = 0;
    for (let f = 0; f < 10; f++) {
      st.unpack(0, 0);
      [st.grounded, st.mode] = [false, MODE_SWIM];
      sample(r, tick + f * 0.5, [{ id: 40, x, z, st, y: sea - 0.3 }]);
      p.beginFrame();
      details.frame(p, cam, r, [], [], null, hf, p.tier, (tick + f * 0.5) * (1000 / TICK_RATE));
      most = Math.max(most, details.pool.count);
    }
    return most;
  };
  plunge(1000);
  expect(play(1001)).toBe(0);
  plunge(1006);
  expect(play(1006)).toBeGreaterThan(0);
});

test("the details' late class defines no field: one made of it holds what one grown into it holds", () => {
  const grown = new Details(reg, pack.header.details, pack.palette, animOf);
  const made = new DETAILS_CODE.late!(reg, pack.header.details, pack.palette, animOf);
  expect(Object.getPrototypeOf(grown)).toBe(DETAILS_CODE.late!.prototype);
  expect(Object.keys(made)).toEqual(Object.keys(grown));
});

const landing = (s: AnimState, t: number): void => {
  if (t < 0.2) s.grounded = false;
  else [s.cue, s.cueStart] = [CUE_LAND, 1006 & 255];
};

artTest("every client that saw a landing makes the same feathers and dust, which land, lie and are gone", () => {
  const a = play("medium", 1, landing, 120);
  const b = play("medium", 1, landing, 120);
  expect(a.p.detailCount).toBeGreaterThan(3);
  expect(hashBytes(new Uint8Array(a.p.details.buffer, 0, a.p.detailCount * DETAIL_FLOATS * 4))).toBe(hashBytes(new Uint8Array(b.p.details.buffer, 0, b.p.detailCount * DETAIL_FLOATS * 4)));
  // Ten seconds on, nothing is left.
  expect(play("medium", 1, landing, 600).details.pool.count).toBe(0);
  // Two seconds on, the feathers lie on the grass, and the dust is gone.
  const c = play("medium", 1, landing, 120);
  const pool = c.details.pool;
  expect(pool.count).toBeGreaterThan(0);
  for (let i = 0; i < pool.count; i++) {
    expect(pool.landed[i]).toBeGreaterThanOrEqual(0);
    expect(Math.abs(pool.y[i]! - hf.heightAt(pool.x[i]!, pool.z[i]!))).toBeLessThan(0.05);
  }
});

artTest("a hundred bodies going down at once keep within the tier's pool, fill and two draws, and low poly makes half as many", () => {
  const down = (s: AnimState, t: number): void => {
    if (t >= 0.1) [s.out, s.cue, s.cueStart] = [true, CUE_TORPOR, 1003];
  };
  for (const tier of ["lowpoly", "medium", "ultra"]) {
    const t = tierOf(tier);
    const run = play(tier, 100, down, 150, 0.9);
    expect(run.most).toBeLessThanOrEqual(t.details.pool);
    // A burst is thinned at its birth, so the fill can pass the cap by at most a burst's.
    expect(run.fill).toBeLessThan(t.details.fill * 1.25);
    expect(run.draws).toBeLessThanOrEqual(2);
  }
  const low = play("lowpoly", 1, landing, 40).most;
  const medium = play("medium", 1, landing, 40).most;
  expect(low).toBeLessThan(medium);
});

artTest("the feathers are written first, to be cut out, and the dust after them far to near, and low poly's shapes are drawn where their twins say", () => {
  const { p, cut } = play("medium", 3, landing, 20);
  expect(cut).toBeGreaterThan(0);
  expect(p.detailCount).toBeGreaterThan(cut);
  let far = Infinity;
  for (let i = 0; i < p.detailCount; i++) {
    const o = i * DETAIL_FLOATS;
    const flags = (p.detailWords[o + DETAIL.misc]! >>> 8) & 255;
    // Feathers are free cards; dust, which faces the eye, is see-through, with the down.
    if (i < cut) expect(flags & DETAIL_PUFF).toBe(0);
    if (i < cut) continue;
    const d = Math.hypot(p.details[o]!, p.details[o + 1]!, p.details[o + 2]!);
    expect(d).toBeLessThanOrEqual(far + 1 / 64);
    far = d;
  }
  expect(DRAW_DETAILS & (DRAW_CUTOUT | DRAW_BLEND)).toBe(0);
  // A feather shows along its middle and not at its corners; a puff is soft at its edge.
  const at = [0, 0, 0];
  shapeOf(0, 0, 0.2, at);
  expect(at[0]).toBe(1);
  shapeOf(0, 0.95, 0.95, at);
  expect(at[0]).toBe(0);
  shapeOf(1, 0.6, 0, at);
  expect(at[0]).toBeGreaterThan(0);
  expect(at[0]).toBeLessThan(1);
  // A particle all but gone keeps one pixel in sixteen.
  let kept = 0;
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) if (detailKeeps(0.07, x, y)) kept++;
  expect(kept).toBe(1);
});

artTest("the rasterizer draws a landing on low poly and on medium from the same numbers the shell is given, pinned", () => {
  const seen: string[] = [];
  for (const tier of ["lowpoly", "medium"]) {
    const view = provingView(160, 120);
    view.scene.assets.tier = tierOf(tier);
    view.scene.viewHeight = 120;
    const seq = playDetails(view, "land", 160, 120, { moments: [0.4], rows: 1 });
    const p = view.scene.packet;
    const frame = seq.frames[0]![0]!;
    // The same frame without its details draws: what they changed.
    const draws = [...Array(p.drawCount).keys()].filter((d) => (p.drawFlags[d]! & DRAW_DETAILS) !== 0);
    for (const d of draws) p.drawInstances[d] = 0;
    view.raster.render(p);
    let changed = 0;
    for (let i = 0; i < frame.length; i += 4) if (frame[i] !== view.raster.color[i] || frame[i + 1] !== view.raster.color[i + 1]) changed++;
    // The picture is held to what they changed, which other work on the ground may move.
    const places = new Float32Array(p.detailCount * DETAIL.colourA);
    for (let k = 0; k < p.detailCount; k++) places.set(p.details.subarray(k * DETAIL_FLOATS, k * DETAIL_FLOATS + DETAIL.colourA), k * DETAIL.colourA);
    seen.push(`${tier}: ${draws.length} draws, ${p.detailCount} particles ${hashBytes(new Uint8Array(places.buffer))}`);
    expect(changed).toBeGreaterThan(400);
    expect(changed).toBeLessThan(4000);
  }
  // They were 1909612026 and 3919961625 until clips were stored to 0.025 degrees and roots to 1/4096 m (pack version 5):
  // the dust starts at most 0.07 mm from where it did.
  expect(seen).toEqual(["lowpoly: 2 draws, 5 particles 1852344675", "medium: 2 draws, 10 particles 325987692"]);
});

artTest("a dodo dropped into the water splashes from its plunge as its sheet says", () => {
  const run = (thrown = false): { drops: number; rings: number; words: number; water: number } => {
    const details = new Details(reg, pack.header.details, pack.palette, animOf);
    const ring = new WaterHitRing(), hits = new WaterHits(ring);
    details.hits = ring;
    const splashes = thrown ? new Splashes(details) : null;
    if (splashes) splashes.hits = ring;
    let water = 0;
    const drops = pack.header.details!.effects.findIndex((e) => e.id.endsWith("/splash_drops"));
    const rings = pack.header.details!.effects.findIndex((e) => e.id.endsWith("/splash_ring"));
    let [x, z] = [172, 250];
    for (let zz = 256; zz < 300; zz++) for (let xx = 140; xx < 200; xx++) if (hf.heightAt(xx, zz) < hf.waterAt(xx, zz) - 0.6 && hf.heightAt(xx + 3, zz) > hf.waterAt(xx + 3, zz)) [x, z] = [xx, zz - 6];
    const sea = hf.waterAt(x, z);
    const p = new FramePacket();
    const cam = new Camera();
    [cam.x, cam.y, cam.z, cam.yaw, cam.pitch] = [x, sea + 1.7, z - 5, 0, -0.3];
    cam.update();
    p.tier = tierOf("medium");
    const r = new RemoteSample(), st = new AnimState(), bird = { id: 40, x, z, st, y: sea + 2 };
    let vy = 0, most = [0, 0];
    for (let f = 0; f < 120; f++) {
      const tick = 1000 + f * 0.5;
      st.unpack(0, 0);
      st.grounded = false;
      if (bird.y < sea) st.mode = MODE_SWIM;
      sample(r, tick, [bird]);
      hits.frame(reg, hf, r, null, -1, [], cam.x, cam.y, cam.z, tick * (1000 / TICK_RATE));
      p.beginFrame();
      splashes?.frame(tick * (1000 / TICK_RATE), p.tier);
      water += splashes?.made ?? 0;
      details.frame(p, cam, r, [], [], null, hf, p.tier, tick * (1000 / TICK_RATE));
      let [d, g] = [0, 0];
      for (let i = 0; i < details.pool.count; i++) {
        if (details.pool.effect[i] === drops) d++;
        if (details.pool.effect[i] === rings) g++;
      }
      most = [Math.max(most[0]!, d), Math.max(most[1]!, g)];
      vy = bird.y > sea - 0.3 ? vy - 9.8 / 60 : 0;
      bird.y = Math.max(sea - 0.3, bird.y + vy / 60);
    }
    return { drops: most[0]!, rings: most[1]!, words: hashBytes(new Uint8Array(details.pool.x.buffer, 0, details.pool.count * 4)), water };
  };
  const a = run();
  // The dodo's sheet: 10 to 16 drops and two rings, thinned by the tier's share.
  expect(a.drops).toBeGreaterThan(3);
  expect(a.drops).toBeLessThanOrEqual(16);
  expect(a.rings).toBeGreaterThan(0);
  expect(a.rings).toBeLessThanOrEqual(2);
  expect(run()).toEqual(a);
  // With the hits' own splashes (render/splashes.ts) the sheet's water is theirs: none of it twice.
  const b = run(true);
  expect([b.drops, b.rings]).toEqual([0, 0]);
  expect(b.water).toBeGreaterThan(10);
});

test("the ground's kind and the dust it gives: sand at the shore, soil from grass, pale stone, none on water", () => {
  const palette = pack.palette;
  const out = [0, 0, 0];
  expect(groundAt(hf, X, hf.heightAt(X, Z), Z)).toBe(GROUND_GRASS);
  expect(dustColour(hf, palette, GROUND_GRASS, X, Z, out)).toBe(true);
  // Dust from grass is the colour of dry soil, warmer than it is green.
  expect(out[0]! > out[2]! && out[1]! < out[0]! + 20).toBe(true);
  expect(groundAt(hf, 256, 0, 256)).toBe(GROUND_STONE);
  expect(groundAt(hf, 172, hf.seaLevel - 1, 256)).toBe(GROUND_WATER);
  expect(dustColour(hf, palette, GROUND_WATER, 172, 256, out)).toBe(false);
  // The proving ground's low grass is no beach: sand is low ground within reach of the sea.
  expect(groundAt(hf, X, hf.seaLevel + 0.5, Z) === GROUND_SAND).toBe(false);
});
