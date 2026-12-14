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

/** Safari: refuses until a touch, then allows until the page is loaded again. */
function safari() {
  const b = browser();
  b.refuse = true;
  return { b, a: new Awake(b), touch(a: Awake, wanted: boolean) { b.refuse = false; a.step(wanted, true); } };
}

test("after a reload with autopilot already on, the player is asked for a touch, and one touch holds the screen", async () => {
  const { b, a, touch } = safari();
  a.step(true);
  await settle();
  expect([a.on, a.tapNeeded]).toEqual([false, true]);
  touch(a, true);
  await settle();
  expect([a.on, a.tapNeeded]).toEqual([true, false]);
  expect(b.screens.length).toBe(1);
});

test("a touch before autopilot starts is used, and nothing is held until it does", async () => {
  const { b, a, touch } = safari();
  touch(a, false);
  await settle();
  expect([b.screens.length, b.screens[0]!.released, a.on, a.tapNeeded]).toEqual([1, 1, false, false]);
  a.step(false, true);
  await settle();
  expect(b.asked).toBe(1);
  a.step(true);
  await settle();
  expect(a.on).toBe(true);
});

test("a touch that comes while the browser is refusing is not lost", async () => {
  const { a, touch } = safari();
  a.step(true);
  touch(a, true);
  await settle();
  expect([a.on, a.tapNeeded]).toEqual([true, false]);
});

test("refused after a touch, the player is not asked for another", async () => {
  const { b, a } = safari();
  a.step(true);
  await settle();
  a.step(true, true);
  await settle();
  expect([a.on, a.tapNeeded]).toEqual([false, false]);
  b.time = AWAKE_RETRY_MS;
  a.step(true);
  await settle();
  expect(a.tapNeeded).toBe(false);
});

test("the request for a touch goes when he stops", async () => {
  const { a } = safari();
  a.step(true);
  await settle();
  a.step(false);
  expect(a.tapNeeded).toBe(false);
});
