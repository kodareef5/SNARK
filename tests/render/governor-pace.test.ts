import { expect, test } from "bun:test";
import { TIERS } from "../../client/core/assets/tiers.ts";
import { Governor, SHARE_LEAST, TARGET_MS, ladder } from "../../client/core/governor.ts";
import { PACE_HZ, Pacer } from "../../client/core/pacer.ts";
import { run } from "../fixtures/frames.ts";

test("at a step's edge, on a display at 120 or 60 a second shared with another job's bursts, the governor moves at most once in three seconds, and no level of any tier takes the sun's shadows", () => {
  for (const t of TIERS) for (const dpr of [1, 2, 3]) for (const l of ladder(t, dpr)) expect(l.tier.shadows.cascades > 0).toBe(t.shadows.cascades > 0);
  for (const display of [1000 / 120, 1000 / 60]) {
    for (const quantized of [true, false]) {
      for (const heavy of [1.06, 2]) {
        // Just over the miss at the tier, or twice it; another job takes a fifth more of the card for a quarter of a second in every half.
        const { governor } = run(5, (t, level) => ({ gpu: TARGET_MS * heavy * 0.96 ** level * (t % 500 < 250 ? 1.2 : 1), display, work: 10 }), { tier: "ultra", dpr: 2, quantized });
        const at = governor.steps.map((s) => s.at);
        const gaps = at.slice(1).map((t, k) => t - at[k]!);
        expect(governor.moved).toBeLessThanOrEqual(5 * 20);
        expect(Math.min(Infinity, ...gaps)).toBeGreaterThanOrEqual(3000);
      }
    }
  }
});

/** Which of `n` animation frames `every` ms apart, with a little wander, a pacer asking `hz` draws. */
function drawn(display: number, hz: number, n = 400, late: (k: number) => number = () => 0): number[] {
  const pacer = new Pacer();
  pacer.hz = hz;
  const out: number[] = [];
  let t = 0;
  for (let k = 0; k < n; k++) {
    t += display + (k % 3 === 0 ? 0.3 : -0.15) + late(k);
    if (pacer.draw(t)) out.push(t);
  }
  return out;
}

const gaps = (at: number[]): number[] => at.slice(1).map((t, k) => Math.round((t - at[k]!) * 10) / 10);

test("a pacer holds 60 a second on a 120 Hz display, every frame on 60 and 90 Hz, 55 on 165, and every frame where asked for none", () => {
  for (const [display, every] of [[1000 / 120, 2], [1000 / 60, 1], [1000 / 90, 1], [1000 / 144, 2], [1000 / 165, 3], [1000 / 240, 4]] as const) {
    const late = gaps(drawn(display, PACE_HZ)).slice(-40);
    expect(Math.min(...late)).toBeGreaterThan((every - 0.2) * display);
    expect(Math.max(...late)).toBeLessThan((every + 0.2) * display);
  }
  expect(Math.max(...gaps(drawn(1000 / 120, 0)).slice(-100))).toBeLessThan(10);
  const p = new Pacer();
  for (let k = 0; k < 100; k++) p.draw(k * (1000 / 120));
  expect(p.interval).toBeCloseTo(1000 / 60, 5);
});

test("a frame that came a display interval late is drawn at once, and the next a whole pace after it", () => {
  const at = drawn(1000 / 120, PACE_HZ, 400, (k) => (k === 300 ? 1000 / 120 : 0));
  const after = gaps(at).slice(-60);
  expect(after.every((g) => g > 15 && g < 26)).toBe(true);
  expect(after.filter((g) => g > 18).length).toBeLessThanOrEqual(1);
});

test("where a busy GPU has slowed the animation frames so the display's rate is never seen, no frame comes 8 ms after a late one", () => {
  // Chrome on a 120 Hz screen with the GPU behind: animation frames at 25 then 8.3 ms, as a capture of Las Vegas showed.
  const pacer = new Pacer();
  const at: number[] = [];
  let t = 0;
  for (let k = 0; k < 400; k++) {
    t += k % 2 === 0 ? 25 : 1000 / 120;
    if (pacer.draw(t)) at.push(t);
  }
  expect(Math.min(...gaps(at))).toBeGreaterThan(12);
  // A 90 Hz screen found to be one is drawn every frame, not every other.
  expect(Math.max(...gaps(drawn(1000 / 90, PACE_HZ)).slice(-40))).toBeLessThan(12);
});

test("on a 165 Hz display held every third frame, the governor holds the pacer's 18.2 ms and takes no step for it", () => {
  const paced = 3000 / 165, governor = new Governor();
  governor.target = paced;
  const { minutes } = run(3, () => ({ gpu: 15, display: paced }), { tier: "high", governor });
  expect(Math.max(...minutes.map((m) => m.most))).toBe(0);
  const { minutes: unpaced } = run(3, () => ({ gpu: 15, display: paced }), { tier: "high" });
  expect(Math.max(...unpaced.map((m) => m.most))).toBeGreaterThan(0);
});

test("a desktop bound by pixels is given room by the scene's share before any level, and gets it back once the scene is lighter", () => {
  const governor = new Governor();
  governor.shares = true;
  // 20 ms at a full share for two minutes, of which 14 is pixels, then a lighter scene.
  const gpu = (t: number): number => (t < 120000 ? 6 + 14 * governor.share ** 2 : 8 + 6 * governor.share ** 2);
  const { minutes } = run(5, (t) => ({ gpu: gpu(t), display: 1000 / 120 }), { tier: "high", dpr: 2, governor });
  expect(Math.max(...minutes.map((m) => m.most))).toBe(0);
  expect(minutes[1]!.median).toBeLessThan(TARGET_MS * 1.03);
  expect(governor.share).toBe(1);
  // Where a level is all that is left, the share is at its floor first.
  const held = new Governor();
  held.shares = true;
  const heavy = run(1, () => ({ gpu: 40, display: 1000 / 120 }), { tier: "high", dpr: 2, governor: held });
  expect(held.share).toBe(SHARE_LEAST);
  expect(heavy.minutes[0]!.most).toBeGreaterThan(0);
});

test("one frame in eight at 25 ms on a 16.7 ms pace takes the share, then levels, though the mean is under the miss", () => {
  const governor = new Governor();
  governor.shares = true;
  let n = 0;
  // Every eighth frame misses its interval until the frame has three levels of room.
  const { minutes } = run(2, (_, level) => ({ gpu: n++ % 8 === 0 && level < 3 ? 20 : 15, display: 1000 / 120 }), { tier: "high", dpr: 2, quantized: true, governor });
  expect(minutes[0]!.median).toBeLessThan(17);
  expect(governor.share).toBe(SHARE_LEAST);
  expect(Math.max(...minutes.map((m) => m.most))).toBeGreaterThanOrEqual(3);
  // Without the share the governor waits for the mean, as it always did.
  n = 0;
  const plain = run(2, (_, level) => ({ gpu: n++ % 8 === 0 && level < 3 ? 20 : 15, display: 1000 / 120 }), { tier: "high", dpr: 2, quantized: true });
  expect(Math.max(...plain.minutes.map((m) => m.most))).toBe(0);
});

test("on a 240 Hz display held every fourth frame, a frame one display interval late is no stutter, and the share and levels stand", () => {
  const display = 1000 / 240, governor = new Governor();
  governor.shares = true;
  governor.target = 4 * display;
  let n = 0;
  // One frame in twelve slips one display interval (20.83 ms): the line a quarter past the pace fell on it by rounding.
  const { minutes } = run(5, () => ({ gpu: n++ % 12 === 0 ? 4.5 * display : 3.5 * display, display }), { tier: "high", dpr: 2, quantized: true, governor });
  expect(Math.max(...minutes.map((m) => m.most))).toBe(0);
  expect(governor.share).toBe(1);
  // A frame a whole 60 Hz interval late still is one.
  n = 0;
  const late = new Governor();
  late.shares = true;
  late.target = 4 * display;
  run(1, () => ({ gpu: n++ % 12 === 0 ? 7.5 * display : 3.5 * display, display }), { tier: "high", dpr: 2, quantized: true, governor: late });
  expect(late.share).toBeLessThan(1);
});

test("a desktop stepped down by a heavy minute tries its tier again within minutes, where a phone waits ten", () => {
  const heavy = (t: number) => t < 60000;
  const desk = run(6, (t, level) => ({ gpu: heavy(t) ? (level < 2 ? 26 : 14) : 12 }), { tier: "high", dpr: 2 });
  expect(desk.minutes[0]!.most).toBeGreaterThan(0);
  expect(desk.minutes.at(-1)!.level).toBe(0);
  const phone = run(6, (t, level) => ({ gpu: heavy(t) ? (level < 2 ? 26 : 14) : 12 }), { tier: "high", dpr: 3, touch: true });
  expect(phone.minutes[0]!.most).toBeGreaterThan(0);
  expect(phone.minutes.at(-1)!.level).toBeGreaterThan(0);
});
