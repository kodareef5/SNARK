import { expect, test } from "bun:test";
import { AWAKE_RETRY_MS, Awake, eeInControl, type HeldScreen } from "../../client/core/awake.ts";
import { BitWriter } from "../../shared/net/codec.ts";
import { EE_DEFAULTS, writeEeNews } from "../../shared/net/ee.ts";

class Screen implements HeldScreen {
  released = 0;
  private told: (() => void)[] = [];
  addEventListener(_: "release", told: () => void): void { this.told.push(told); }
  async release(): Promise<void> { this.released++; this.lose(); }
  lose(): void { for (const t of this.told) t(); }
}

function browser() {
  const b = {
    asked: 0, time: 0, away: false, refuse: false, screens: [] as Screen[],
    async ask(): Promise<HeldScreen> {
      b.asked++;
      if (b.refuse) throw new Error("NotAllowedError");
      const s = new Screen();
      b.screens.push(s);
      return s;
    },
    hidden: () => b.away,
    now: () => b.time,
  };
  return b;
}

const settle = () => new Promise<void>((r) => setTimeout(r, 0));

test("the screen is held once while Sir. EE is in control and let go when he stops", async () => {
  const b = browser(), a = new Awake(b);
  a.step(false);
  expect(b.asked).toBe(0);
  a.step(true);
  a.step(true);
  await settle();
  a.step(true);
  expect([b.asked, a.on]).toEqual([1, true]);
  a.step(false);
  expect([b.screens[0]!.released, a.on]).toEqual([1, false]);
});

test("the screen is held again after the page was hidden", async () => {
  const b = browser(), a = new Awake(b);
  a.step(true);
  await settle();
  b.away = true;
  b.screens[0]!.lose();
  a.step(true);
  expect([b.asked, a.on]).toEqual([1, false]);
  b.away = false;
  a.step(true);
  await settle();
  expect([b.asked, a.on]).toEqual([2, true]);
});

test("a refusal waits before asking again, and a touch asks at once", async () => {
  const b = browser(), a = new Awake(b);
  b.refuse = true;
  a.step(true);
  await settle();
  a.step(true);
  expect(b.asked).toBe(1);
  a.step(true, true);
  await settle();
  expect(b.asked).toBe(2);
  b.refuse = false;
  b.time = AWAKE_RETRY_MS;
  a.step(true);
  await settle();
  expect([b.asked, a.on]).toEqual([3, true]);
});

test("a hold that arrives after he stopped is let go", async () => {
  const b = browser(), a = new Awake(b);
  a.step(true);
  a.step(false);
  await settle();
  expect([b.screens[0]!.released, a.on]).toEqual([1, false]);
});

test("autopilot counts as control between jobs, and a closed connection never does", () => {
  const told = (active: boolean, bits: number) => {
    const w = new BitWriter(512);
    writeEeNews(w, null, null, undefined, { active, policy: EE_DEFAULTS, stage: "" });
    return { bits, doing: "", why: "", at: 0, kind: 0, more: w.bytes().slice() };
  };
  expect(eeInControl({ state: "active", ee: null })).toBe(false);
  expect(eeInControl({ state: "active", ee: told(false, 1) })).toBe(false);
  expect(eeInControl({ state: "active", ee: told(true, 1) })).toBe(true);
  expect(eeInControl({ state: "active", ee: told(false, 3) })).toBe(true);
  expect(eeInControl({ state: "closed", ee: told(true, 3) })).toBe(false);
});
