import { expect, test } from "bun:test";
import { TIERS, canvasRatio, forTouch, tierOf } from "../../client/core/assets/tiers.ts";
import { DETAILS_DRAWN, Governor, JOIN_MS, PHONE_MS, TARGET_MS, ladder, middleMean, workMs } from "../../client/core/governor.ts";
import { HudModel } from "../../client/core/hud.ts";
import { levels, replay, sceneOf } from "../../tools/bench/governor.ts";
import { phoneSoaks, run } from "../fixtures/frames.ts";
import { artTest } from "../fixtures/needs-art.ts";

/**
 * The screens' steps, the prints' and the sky view's, which come first on every tier that has them and are passed by where
 * no screen, print or sky view is drawn, as in these frames.
 */
const EYE_STEPS = ["the sky view: no shadow", "the sky view: its closest rung raised"];
const SCREEN_STEPS = ["screens: clips at 10 frames a second", "screens: stills only", "screens: the nearest 8", "screens: off", "prints: swatches", ...EYE_STEPS];
const S = SCREEN_STEPS.length;
/** Each step past the screens' leaves this share of the GPU's time: a made-up card on which every step buys a little. */
const leave = (level: number): number => 0.88 ** Math.max(0, level - S);

test("a tier's levels are its steps that change something, on a desktop's high the scene's pixels first, then levels and leaves, small details last, none takes the sun's shadows, and none touches the near nodes or the far bases", () => {
  const names = (tier: string, dpr: number) => ladder(tierOf(tier), dpr).map((l) => l.name);
  const details = "small details: half the pool, of each burst and of the fill";
  const levels = ["levels: half again the error", "levels: twice the error", "levels: three times the error"];
  const city = "the far city's levels to 70% as far";
  const view = "the view to 4 km";
  const scene = ["the scene at 90% a side", "the scene at 80% a side", "the scene at 70% a side"];
  expect(names("high", 3)).toEqual(["the tier", ...SCREEN_STEPS, ...scene, levels[0], city, view, "leaves: the frame's triangles to 75%", "the farther cascade every other frame", levels[1], "far trees, rocks and bushes to 70% as far", "leaves: the frame's triangles to 50%", levels[2], "one cascade fewer", "bodies a level coarser", "85% of the pixels a side", "70% of the pixels a side", details]);
  // A screen of one device pixel a CSS pixel has no pixels to spare; low poly casts nothing.
  expect(names("medium", 1)).not.toContain("85% of the pixels a side");
  // Low poly decodes no clip and draws its eight screens at most, so it can only turn them off.
  expect(names("lowpoly", 1)).toEqual(["the tier", "screens: off", EYE_STEPS[1], levels[0], city, "leaves: the frame's triangles to 75%", levels[1], "far trees, rocks and bushes to 70% as far", "leaves: the frame's triangles to 50%", levels[2], "bodies a level coarser", details]);
  // The view comes in to 4 km on high and ultra, which see farther, and the touch rule's high sees no farther than that;
  // like the far city's levels nearer, it is passed by where the far city draws little.
  expect(TIERS.map((t) => ladder(t, 1).find((l) => l.name === view)?.tier.viewDistance ?? 0)).toEqual([0, 0, 4000, 4000]);
  expect(ladder(forTouch(tierOf("high"), true), 3).map((l) => l.name)).not.toContain(view);
  expect(ladder(tierOf("high"), 3).filter((l) => l.city).map((l) => l.name)).toEqual([city, view]);
  const medium = ladder(tierOf("medium"), 3).map((l) => [l.tier.budget.triangles, Math.round(l.tier.threshold * 100) / 100, l.tier.shadows.cascades, l.tier.bodyError, l.tier.pixelRatio, l.tier.details.pool]);
  expect(medium).toEqual([...Array(S + 1).fill([4e6, 0.22, 2, 1, 1.5, 1536]), [4e6, 0.33, 2, 1, 1.5, 1536], [4e6, 0.33, 2, 1, 1.5, 1536], [3e6, 0.33, 2, 1, 1.5, 1536], [3e6, 0.33, 2, 1, 1.5, 1536], [3e6, 0.44, 2, 1, 1.5, 1536], [3e6, 0.44, 2, 1, 1.5, 1536], [2e6, 0.44, 2, 1, 1.5, 1536], [2e6, 0.66, 2, 1, 1.5, 1536], [2e6, 0.66, 1, 1, 1.5, 1536], [2e6, 0.66, 1, 2, 1.5, 1536], [2e6, 0.66, 1, 2, 1.27, 1536], [2e6, 0.66, 1, 2, 1.05, 1536], [2e6, 0.66, 1, 2, 1.05, 768]]);
  // The far city's step draws the same forms nearer, so nothing made of them is made again.
  const form = ({ to: _, ...f }: { to: number }) => f;
  const [atTier, nearer] = [ladder(tierOf("medium"), 3)[S + 1]!.tier.city.levels, ladder(tierOf("medium"), 3)[S + 2]!.tier.city.levels];
  expect(nearer.map(form)).toEqual(atTier.map(form));
  expect(nearer[0]!.to / 1.08).toBeGreaterThan(362);
  expect(nearer[2]!.to).toBeLessThan(atTier[2]!.to);
  for (const [i, level] of nearer.entries()) {
    expect(level.to).toBeGreaterThan(i ? nearer[i - 1]!.to : 0);
    expect(level.to).toBeLessThanOrEqual(atTier[i]!.to);
  }
  for (const t of TIERS) {
    for (const { tier } of ladder(t, 3)) {
      expect([tier.nodes, tier.reach.bases, tier.split, tier.view, tier.texture, tier.name, tier.shadows.distance, tier.shadows.size]).toEqual([t.nodes, t.reach.bases, t.split, t.view, t.texture, t.name, t.shadows.distance, t.shadows.size]);
      expect(tier.pixelRatio === t.pixelRatio || tier.pixelRatio >= 1).toBe(true);
    }
  }
  // The same tier and screen give the same copies, so the renderer's programs are made once.
  expect(ladder(tierOf("high"), 3)[3]!.tier).toBe(ladder(tierOf("high"), 3)[3]!.tier);
});

test("high and ultra give back the scene's pixels first, which the finish takes up to the canvas, and no step takes the light target; no tier draws past the screen's own pixels to give back; a phone's ladder has none of these", () => {
  const own = "no more pixels than the screen's own";
  const names = (tier: string, dpr: number) => ladder(tierOf(tier), dpr).map((l) => l.name);
  const scene = ["the scene at 90% a side", "the scene at 80% a side", "the scene at 70% a side"];
  const after = ["small details: half the pool, of each burst and of the fill"];
  expect(names("ultra", 1).slice(0, S + 5)).toEqual(["the tier", ...SCREEN_STEPS, ...scene, "levels: half again the error"]);
  // With the light target the canvas's pixel steps are the scene's too, so a screen of one device pixel a CSS pixel has them.
  for (const dpr of [1, 1.5]) expect(names("ultra", dpr).slice(-4)).toEqual(["bodies a level coarser", "85% of the pixels a side", "70% of the pixels a side", ...after]);
  for (const t of TIERS) for (const dpr of [1, 1.5, 2, 3]) expect(names(t.name, dpr).includes(own)).toBe(false);
  // No step turns the light target off or draws the canvas at more pixels than the tier did.
  for (const t of TIERS) for (const dpr of [1, 1.5, 2, 3]) for (const { tier } of ladder(t, dpr)) {
    expect(tier.post !== null).toBe(t.post !== null);
    expect(canvasRatio(tier, dpr, 2560, 1440)).toBeLessThanOrEqual(canvasRatio(t, dpr, 2560, 1440));
  }
  // Each step takes its share of the scene a side, steps adding up, and the canvas keeps its pixels.
  const ultra = ladder(tierOf("ultra"), 1.5);
  expect(ultra.map((l) => [l.tier.post !== null, l.tier.contact])).toEqual(ultra.map(() => [true, true]));
  expect(ultra.map((l) => Math.round((l.tier.post?.scale ?? 1) * 1000) / 1000)).toEqual([...Array(S + 1).fill(1), 0.9, 0.8, 0.7, ...Array(11).fill(0.7), 0.595, 0.49, 0.49]);
  expect(ultra.map((l) => canvasRatio(l.tier, 1.5, 2560, 1440))).toEqual(Array(S + 18).fill(1.5));
  // A phone draws no light target, and its ladder is what it was.
  expect(ladder(forTouch(tierOf("high"), true), 3).map((l) => l.name)).toEqual(["the tier", ...SCREEN_STEPS, "levels: half again the error", "the far city's levels to 70% as far", "leaves: the frame's triangles to 75%", "the farther cascade every other frame", "levels: twice the error", "far trees, rocks and bushes to 70% as far", "leaves: the frame's triangles to 50%", "levels: three times the error", "one cascade fewer", "bodies a level coarser", "85% of the pixels a side", "70% of the pixels a side", "small details: half the pool, of each burst and of the fill"]);
  expect(ladder(forTouch(tierOf("high"), true), 3).map((l) => l.tier.pixelRatio).slice(-3)).toEqual([1.7, 1.4, 1.4]);
});

test("a frame's work counts what it casts into the sun's maps beside what it draws, at the iPhone's costs", () => {
  expect(workMs(1e6, 0, 0, 0, 1024)).toBeCloseTo(6.5, 5);
  // A triangle cast into the touch rule's 1,024 maps asks a quarter of what drawing it does, into a 2,048 one three fifths.
  expect(workMs(0, 0, 1e6, 0, 1024) / workMs(1e6, 0, 0, 0, 1024)).toBeCloseTo(0.28, 2);
  expect(workMs(0, 0, 1e6, 0, 2048) / workMs(1e6, 0, 0, 0, 1024)).toBeCloseTo(0.58, 2);
  expect(workMs(0, 1024, 0, 1024, 1024)).toBeCloseTo(2048 * PHONE_MS.draw, 5);
});

test("the mean of the middle eight tenths is not moved by a hitch", () => {
  expect(middleMean([...Array(19).fill(16.7), 400])).toBeCloseTo(16.7, 5);
  expect(middleMean([...Array(10).fill(16.7), ...Array(10).fill(33.3)])).toBeCloseTo(25, 5);
});

artTest("the iPhone's kept soaks, replayed with what each step leaves of the phone's GPU in the soak's own scene, hold 60 a second at minute 10 and never step back while the phone warms", () => {
  const soaks = phoneSoaks();
  expect(soaks.length).toBe(3);
  for (const soak of soaks) {
    const rows = levels(sceneOf(soak), forTouch(tierOf(soak.tier), true), 4);
    const left = rows.map((r) => r.ms / rows[0]!.ms);
    // Every level leaves less than the one before it, or the same where its step has nothing to take in the scene.
    for (let l = 1; l < left.length; l++) expect(left[l]!).toBeLessThanOrEqual(left[l - 1]! + 0.005);
    const { minutes, steps } = replay(soak, left);
    expect(minutes[9]!.median, soak.name).toBeLessThanOrEqual(TARGET_MS + 0.5);
    for (const m of minutes.slice(1)) expect(m.median, soak.name).toBeLessThan(17.8);
    expect(steps.length).toBeGreaterThanOrEqual(2);
    expect(steps.filter((s) => s.name.startsWith("back from")), soak.name).toEqual([]);
  }
});

test("a hitch, a collected heap, uploads, a hidden page and a lost context are no reason to step", () => {
  const { governor } = run(5, (t) => {
    const s = Math.floor(t / 1000);
    if (s === 60 && t % 1000 < 20) return { gpu: 400 };
    if (s === 90) return { gpu: 14, gap: 30000 };
    if (s >= 120 && s < 125) return { gpu: 45, busy: true };
    if (s >= 150 && s < 152) return { gpu: 60 };
    return { gpu: 14 };
  });
  expect(governor.steps).toEqual([]);
  // A lost context: the page draws nothing and then sends everything again.
  const g = new Governor();
  run(1, () => ({ gpu: 14 }), { governor: g });
  g.pause(60000);
  run(1, (t) => ({ gpu: t < 15000 ? 40 : 14 }), { governor: g });
  expect(g.steps).toEqual([]);
});

test("nothing counts in the first seconds after a join, or after a tier the player chose", () => {
  const { governor } = run(0.24, () => ({ gpu: 30 }));
  expect(governor.steps).toEqual([]);
  const g = run(1, (_, level) => ({ gpu: 30 * leave(level) })).governor;
  expect(g.level).toBeGreaterThan(0);
  // The player picks another tier: the governor starts again from it, and waits.
  expect(g.tier(tierOf("medium"), true, 3, 61000)).toBe(tierOf("medium"));
  expect(g.level).toBe(0);
  expect(g.steps.at(-1)!.why).toBe("a tier chosen");
  expect(JOIN_MS).toBeGreaterThanOrEqual(10000);
});

/** The steps down a governor took, without its tries of the level above and their undoing: a desktop tries within minutes. */
const downs = (g: Governor) => g.steps.filter((s) => !/with no missed frame|^the try missed/.test(s.why));

test("main-thread load is not the GPU's, and steps that buy nothing are undone", () => {
  // Our code takes 22 of 25 ms: no GPU step would help.
  expect(run(5, () => ({ gpu: 8, ours: 25 })).governor.steps).toEqual([]);
  // Frames slowed by something no step touches, and not paced by the display. A step buys nothing, so does the next,
  // and both are undone and passed over; the next misses take the two after them, and so on down the ladder with no
  // rest between, each step tried once. When none is left the governor says the GPU is not what is slow, rests, and is
  // at the tier. With no crowns near to give and no far city, the leaves steps and the far city's are passed by.
  const { governor } = run(10, (t) => ({ gpu: 24 + 3 * Math.sin(t / 37) }));
  expect(governor.level).toBe(0);
  const down = governor.steps.filter((s) => !s.name.startsWith("back from")).map((s) => s.level);
  expect(new Set(down).size).toBe(down.length);
  expect(down.length).toBeGreaterThanOrEqual(8);
  const back = governor.steps.filter((s) => s.name.startsWith("back from"));
  expect(back.slice(0, -1).every((s) => s.why.endsWith("they are passed over"))).toBe(true);
  expect(back.at(-1)!.why.endsWith("the GPU is not what is slow")).toBe(true);
  // The whole ladder is walked in under three minutes, where a rest after each pair took a quarter of an hour.
  expect(back.at(-1)!.at).toBeLessThan(180_000);
  // A step this card does not need is passed for the next, which it does.
  const passed = run(2, (_, level) => ({ gpu: 20 * [1, 0.95, 0.95, 0.8][Math.min(Math.max(0, level - S), 3)]!, crowns: 1, city: 1 })).governor;
  expect(downs(passed).map((s) => s.level - S)).toEqual([1, 2, 3]);
  expect(downs(passed)[2]!.why).toBe("the step before left the frame at 19 ms, from 19");
  // Two that buy nothing are undone and passed over, and the next misses go to the step past them with no rest between.
  const over = run(3, (_, level) => ({ gpu: 22 * [1, 0.9, 0.9, 0.9, 0.7][Math.min(Math.max(0, level - S), 4)]!, crowns: 1, city: 1 })).governor;
  expect(downs(over).map((s) => s.level - S)).toEqual([1, 2, 3, 1, 4]);
});

test("a step taken before a flight and judged after it, over a heavier place, stands, and the steps after it are judged against that place", () => {
  // 21 ms where the player stands, then 13 s of flying with uploads in every frame, then a city at 27 ms, where each
  // step past the screens' takes a tenth off. This is the Las Vegas flight of 2026-11-28, which undid two steps that
  // had helped, passed them over for 16 minutes and left the frame at 27 ms.
  const heavy = (level: number): number => 27 * 0.9 ** Math.max(0, level - S);
  const { governor } = run(2, (t, level) => (t < 21_000 ? { gpu: 21 } : t < 34_000 ? { gpu: 30, busy: true } : { gpu: heavy(level) }));
  expect(governor.steps.filter((s) => s.why.includes("not what is slow") || s.name.startsWith("back from"))).toEqual([]);
  // It goes down until the city is drawn in time, and stays: the level it was at before its last step was too slow.
  expect(heavy(governor.level)).toBeLessThanOrEqual(TARGET_MS * 1.03);
  expect(heavy(governor.steps.at(-2)!.level)).toBeGreaterThan(TARGET_MS);
});

test("a step is not called useless by frames that asked more of the GPU than those before it", () => {
  // The first step past the screens' buys nothing. Under the second, which takes a quarter off, the player comes on a
  // city: the frame goes from 20 ms to 28 and asks 1.4 times as much of the GPU. 28 less a quarter is 21, no shorter
  // than the 20 before, yet the step helped. It stands, and the third brings the frame in time.
  const gain = [1, 1, 0.75, 0.6];
  const { governor } = run(1, (t, level) => {
    const scene = t < 23_500 ? 1 : 1.4;
    return { gpu: 20 * scene * gain[Math.min(Math.max(0, level - S), 3)]!, work: 10 * scene, crowns: scene, city: scene };
  });
  expect(governor.steps.filter((s) => s.why.includes("not what is slow"))).toEqual([]);
  expect(governor.steps.map((s) => s.level - S)).toEqual([1, 2, 3]);
});

test("leaves give where crowns near can and the far city's step where it draws much, and each is passed by where it cannot", () => {
  // A wood: crowns near take a third of the frame. The scene's pixels and levels give first, then leaves. The card is
  // as heavy past the scene's steps as one at 24 ms.
  const scene = ["the scene at 90% a side", "the scene at 80% a side", "the scene at 70% a side", "levels: half again the error"];
  const heavy = 24 / leave(S + 3);
  const wood = run(3, (_, level) => ({ gpu: heavy * leave(level), work: 20, crowns: 7 })).governor;
  expect(downs(wood).map((s) => s.name)).toEqual([...scene, "leaves: the frame's triangles to 75%"]);
  // A base with no trees: from levels to the farther cascade, the leaves' step passed by, and the far city's.
  const base = run(3, (_, level) => ({ gpu: heavy * leave(level), work: 20 })).governor;
  expect(downs(base).map((s) => s.name)).toEqual([...scene, "the farther cascade every other frame"]);
  // Downtown: the far city a third of the frame's work. Levels give first, then the far city's levels nearer.
  const downtown = run(3, (_, level) => ({ gpu: heavy * leave(level), work: 20, city: 7 })).governor;
  expect(downs(downtown).map((s) => s.name)).toEqual([...scene, "the far city's levels to 70% as far", "the view to 4 km"]);
});

test("a scene too heavy for good goes to the last step and stays there, trying the level above rarely", () => {
  // Only the last of high's levels brings it within the frame.
  const { minutes, governor } = run(40, (_, level) => ({ gpu: 160 * leave(level), screens: DETAILS_DRAWN }));
  expect(minutes.at(-1)!.level).toBe(ladder(tierOf("high"), 3).length - 1);
  const tries = governor.steps.filter((s) => s.why.includes("with no missed frame")).length;
  expect(tries).toBeLessThanOrEqual(5);
  // Each try missed and was undone at once.
  expect(governor.steps.filter((s) => s.why.startsWith("the try missed")).length).toBe(tries);
});

test("a scene that lightens is drawn at its tier again, and one that lightens and comes back does not flap", () => {
  // Heavy for two minutes, then a fifth of the work and of the GPU's time.
  const { minutes } = run(10, (t, level) => (t < 120000 ? { gpu: 26 * leave(level), work: 20 } : { gpu: 6 * leave(level), work: 4 }));
  expect(minutes[1]!.most).toBeGreaterThan(1);
  expect(minutes.at(-1)!.level).toBe(0);
  // A camera that turns from a heavy base to the sea and back every 20 s for twelve minutes.
  const turning = run(12, (t, level) => (Math.floor(t / 20000) % 2 === 0 ? { gpu: 24 * leave(level), work: 20 } : { gpu: 9 * leave(level), work: 4 }));
  const tries = turning.governor.steps.filter((s) => s.level < (turning.governor.steps[turning.governor.steps.indexOf(s) - 1]?.level ?? 0)).length;
  expect(tries).toBeLessThanOrEqual(8);
});

test("with no GPU timer and a display that shows only whole intervals, a GPU at 22 ms that reads as a steady 33.3 is stepped down until frames come at 16.7, and a try back up that finds 33.3 again is undone", () => {
  // A card with no crowns near and no far city, on which the leaves' and the far city's steps buy nothing.
  const bought = (level: number): number => ladder(tierOf("high"), 3).slice(1, level + 1).filter((l) => !l.leaves && !l.city && !l.screens).length;
  const { minutes, governor } = run(30, (_, level) => ({ gpu: 22 * leave(bought(level)) }), { quantized: true });
  expect(governor.steps[0]!.why).toBe("33 ms a frame, 2 display intervals");
  expect(governor.level).toBeGreaterThan(0);
  for (const m of minutes.slice(2)) expect(m.median).toBeLessThan(17.2);
  const tries = governor.steps.filter((s) => s.why.includes("with no missed frame"));
  expect(tries.length).toBeGreaterThan(0);
  expect(governor.steps.filter((s) => s.why.startsWith("the try missed")).length).toBe(tries.length);
  expect(governor.paced).toBe(0);
});

test("a display at half rate, saving power, is told from a slow GPU by stepping once through the ladder, which moves nothing: the tier comes back and is kept", () => {
  for (const quantized of [true, false]) {
    const { minutes, governor } = run(20, () => ({ gpu: 5, display: 1000 / 30 }), { quantized });
    // Every level but the leaves' and the far city's, passed by with no crowns near to give and no city, and then back to
    // the tier.
    const every = ladder(tierOf("high"), 3).flatMap((l, k) => (k > 0 && !l.leaves && !l.city && !l.screens && !l.details ? [k] : []));
    expect(governor.steps.map((s) => s.level)).toEqual([...every, 0]);
    expect(governor.steps.at(-1)!.why).toBe("frames stayed at 33 ms at every level: the display's rate");
    expect([governor.level, Math.round(governor.paced)]).toEqual([0, 33]);
    expect(minutes.at(-1)!.level).toBe(0);
    expect(minutes.slice(2).every((m) => m.most === 0)).toBe(true);
  }
  // Shown faster again, as when the phone leaves its power saving, it is a 60 a second display once more, and a GPU that
  // then falls behind it is stepped down.
  const back = run(12, (t, level) => (t < 300000 ? { gpu: 5, display: 1000 / 30 } : { gpu: (t < 420000 ? 5 : 22) * leave(level) })).governor;
  expect(back.paced).toBe(0);
  expect(back.level).toBeGreaterThan(0);
});

test("the frame numbers say what the governor did", () => {
  const hud = new HudModel();
  [hud.fps, hud.steady] = [60, " (2 down: 85% of the pixels a side)"];
  hud.formatReadout();
  expect(hud.readout[2]!.startsWith("60 fps (2 down: 85% of the pixels a side)  ")).toBe(true);
});

test("a held level never moves, as the pages that pin pictures and hashes have it", () => {
  const g = new Governor();
  g.held = 0;
  const { governor } = run(3, () => ({ gpu: 40 }), { governor: g });
  expect([governor.level, governor.steps.length]).toEqual([0, 0]);
  g.held = 2;
  expect(g.tier(tierOf("high"), true, 3, 0)).toBe(ladder(tierOf("high"), 3)[2]!.tier);
  // Turned off by the player, the tier is drawn as it is.
  const on = run(1, (_, level) => ({ gpu: 30 * leave(level) })).governor;
  expect(on.tier(tierOf("high"), false, 3, 70000)).toBe(tierOf("high"));
});

test("the last step needs effects in the current view", () => {
  const tried = (screens: number) => run(2, () => ({ gpu: 33, screens }), { tier: "high", dpr: 3, quantized: true })
    .governor.steps.some(s => s.name.startsWith("small details:"));
  expect([tried(0), tried(DETAILS_DRAWN)]).toEqual([false, true]);
});

test("tracking at 50 degrees a second stays sharp even after a late frame", () => {
  const t = JOIN_MS + 100, dt = 1000 / 60;
  const pan = (degrees: number, fov: number) => {
    const g = new Governor();
    g.shares = true;
    g.tier(tierOf("high"), true, 1, 0);
    const cam = { yaw: 0, pitch: 0, fovY: fov * Math.PI / 180, zoom: 1, windowed: false };
    g.turnShare(t, cam, true);
    g.frame(t, 33, 3, false, 1);
    cam.yaw += degrees * Math.PI / 180 * dt / 1000;
    return g.turnShare(t + dt, cam, true);
  };
  for (const fov of [50, 70, 100]) {
    expect(pan(50, fov)).toBe(1);
    expect(pan(1.5 * fov, fov)).toBe(1);
    expect(pan(1.75 * fov, fov)).toBeCloseTo(0.875, 3);
    expect(pan(2 * fov, fov)).toBeCloseTo(0.75, 3);
    expect(pan(4 * fov, fov)).toBe(0.75);
  }
});

test("late frames soften a fast pan until the camera settles or zooms", () => {
  const g = new Governor(), tier = tierOf("high"), t = JOIN_MS + 100;
  const cam = { yaw: Math.PI, pitch: 0, fovY: 1, zoom: 1, windowed: false };
  g.shares = true;
  g.tier(tier, true, 1, 0);
  const move = (n: number, yaw: number, auto = true) => g.turnShare(t + n, { ...cam, yaw }, auto);
  expect(move(0, 0)).toBe(1);
  expect(move(20, 0.1)).toBe(1);
  g.frame(t + 20, 33, 3, false, 1);
  expect(move(40, 0.18)).toBe(0.75);
  expect(move(60, 0.18)).toBe(1);
  expect(move(80, 0.2, false)).toBe(1);
  expect(move(100, Math.PI)).toBe(1);
  expect(move(120, -Math.PI + 0.001)).toBe(1);
  expect(g.turnShare(t + 140, { ...cam, pitch: 0.1 }, true)).toBe(0.75);
  expect(g.turnShare(t + 160, { ...cam, zoom: 2 }, true)).toBe(1);
  expect(g.turnShare(t + 180, { ...cam, windowed: true }, true)).toBe(1);
  expect(move(200, 0)).toBe(1);
  g.share = 0.8;
  expect(move(220, 0.035)).toBe(0.8);
  expect(move(240, 0.12)).toBe(0.75);
  g.share = 1;
  g.held = 0;
  expect(move(260, 0.1)).toBe(1);
  g.held = null;
  expect(move(1600, 0.3)).toBe(1);
  expect(move(1620, 0.4)).toBe(1);
  g.tier(tier, false, 1, t + 1640);
  g.frame(t + 1640, 33, 3, false, 1);
  expect(move(1660, 0.5)).toBe(1);
});
