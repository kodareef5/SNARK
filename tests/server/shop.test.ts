import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TICK_RATE } from "../../shared/coords.ts";
import { idOf } from "../../shared/ids.ts";
import { deathLoss, fee, parseAmounts, pointsText, rewardFor, splitSpend } from "../../shared/shop/rules.ts";
import { ShopStore } from "../../server/shop/store.ts";
import { idText } from "../../server/survivor-ids.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { camp, id, look, press, record, survivor, until } from "../kit/kit.ts";

const A = idOf(1, 1);
const B = idOf(1, 2);

/** Runs the world to a second past its next round of `minutes`. */
function pastRound(h: ReturnType<typeof camp>["h"], minutes: number): void {
  const round = minutes * 60 * TICK_RATE;
  h.run(((round - (h.host.world.tick % round)) / TICK_RATE + 1) * 1000);
}

function tempFile(): { path: string; done(): void } {
  const dir = mkdtempSync(join(tmpdir(), "snark-shop-"));
  return { path: join(dir, "shop.sqlite"), done: () => rmSync(dir, { recursive: true, force: true }) };
}

test("time pays the best group's amount, or all of them stacked", () => {
  const { amounts, faults } = parseAmounts("Default=10, Vip=25 Gold=40 bad=-1 junk");
  expect(faults).toEqual(["bad=-1", "junk"]);
  expect(rewardFor(["Default", "VIP"], amounts, false)).toBe(25);
  expect(rewardFor(["Default", "VIP", "gold"], amounts, true)).toBe(75);
  expect(rewardFor(["Nobody"], amounts, false)).toBe(0);
});

test("a death takes a share between the least and the most, above the floor", () => {
  const rule = { least: 0.1, most: 0.5, floor: 100 };
  expect(deathLoss(1100, rule, 0)).toBe(100);
  expect(deathLoss(1100, rule, 1)).toBe(500);
  expect(deathLoss(50, rule, 1)).toBe(0);
  expect(deathLoss(1000, { least: 2, most: -1, floor: 0 }, 0.5)).toBe(500);
  expect(splitSpend(30, 100, 50)).toEqual({ wallet: 30, bank: 20 });
  expect(splitSpend(30, 10, 50)).toBeNull();
  expect(fee(10, 0.01)).toBe(1);
});

test("two maps on one file cannot spend the same points", () => {
  const file = tempFile();
  try {
    const one = new ShopStore(file.path, 1, () => 1000);
    const two = new ShopStore(file.path, 2, () => 1000);
    one.change(A, 100, 0, "AddPoints", "admin");
    expect(two.account(A).wallet).toBe(100);
    expect(one.spend(A, 70, false, "buy", "")?.wallet).toBe(30);
    expect(two.spend(A, 70, false, "buy", "")).toBeNull();
    expect(two.spend(A, 30, false, "buy", "")?.wallet).toBe(0);
    expect(one.change(A, -1, 0, "take", "")).toBeNull();
    expect(one.ledger(A, 10).map((r) => [r.world, r.wallet, r.reason])).toEqual([[2, -30, "buy"], [1, -70, "buy"], [1, 100, "AddPoints"]]);
    one.close();
    two.close();
  } finally {
    file.done();
  }
});

test("points are written with a comma at each thousand", () => {
  expect([0, 999, 1000, 12345.9, 1234567, 1_000_000_000, -2500].map(pointsText)).toEqual(["0", "999", "1,000", "12,345", "1,234,567", "1,000,000,000", "-2,500"]);
});

test("a round counts each survivor's minutes and pays what it is owed", () => {
  const store = new ShopStore(":memory:", 1, () => 0);
  const paid = store.play([{ id: A, name: "ada", minutes: 5, pays: 10 }, { id: B, name: "bob", minutes: 5, pays: 0 }]);
  expect(paid.map((p) => [p.id, p.paid])).toEqual([[A, 10]]);
  expect(store.account(A)).toMatchObject({ wallet: 10, played: 5 });
  expect(store.account(B)).toMatchObject({ wallet: 0, played: 5 });
});

test("a death takes no more points until its wait has passed", () => {
  let now = 1000;
  const store = new ShopStore(":memory:", 1, () => now);
  store.change(A, 1000, 500, "AddPoints", "");
  const half = (w: number): number => w / 2;
  expect(store.lose(A, B, 60_000, half, "killed")).toMatchObject({ taken: 500, victim: { wallet: 500, bank: 500 }, to: { wallet: 500 } });
  now = 31_000;
  expect(store.lose(A, B, 60_000, half, "killed")).toBeNull();
  now = 62_000;
  expect(store.lose(A, "", 60_000, half, "death")).toMatchObject({ taken: 250, to: null });
  expect(store.account(B).wallet).toBe(500);
});

test("the world's clock pays everyone logged in at once, each from its second round", () => {
  const { h, ada } = camp({ rules: { ShopEnabled: true, ShopRewardMinutes: 1, ShopRewardGroups: "Default=10" } });
  expect(h.say(ada, "points")).toEqual(["You have 0 Points. Time played pays 10 Points in 2 min."]);
  // Ada's first round checks her in. Bob joins after it, so the next round pays her and checks him in.
  pastRound(h, 1);
  expect(h.say(ada, "points")).toEqual(["You have 0 Points. Time played pays 10 Points in 1 min."]);
  const bob = survivor(h, "bob");
  pastRound(h, 1);
  expect([h.say(ada, "points")[0], h.say(bob, "points")[0]]).toEqual(["You have 10 Points. Time played pays 10 Points in 1 min.", "You have 0 Points. Time played pays 10 Points in 1 min."]);
  pastRound(h, 1);
  expect([h.say(ada, "points")[0], h.say(bob, "points")[0]].map((l) => l!.slice(0, 18))).toEqual(["You have 20 Points", "You have 10 Points"]);
});

test("an idle survivor is not paid where the host sets idle minutes", () => {
  const { h, ada } = camp({ rules: { ShopEnabled: true, ShopRewardMinutes: 1, ShopIdleMinutes: 0.5, ShopRewardGroups: "Default=10" } });
  h.run(150_000);
  expect(h.say(ada, "points")[0]).toStartWith("You have 0 Points");
});

test("admins add and set points, and survivors trade them", () => {
  const { h, ada, me } = camp({ rules: { ShopEnabled: true, ShopCurrency: "Coins", ShopTradeTax: 0.1 } });
  const bob = survivor(h, "bob", { cheats: false });
  expect(h.say(ada, `AddPoints ${idText(me)} 500`)).toEqual([`ada (${idText(me)}) has 500 Coins.`]);
  expect(h.say(ada, "SetPoints ada 300")).toEqual([`ada (${idText(me)}) has 300 Coins.`]);
  expect(h.say(bob, "AddPoints bob 5")[0]).toStartWith("denied");
  expect(h.say(ada, "trade bob 100")).toEqual(["You gave bob 90 Coins (10 Coins tax). You have 200 Coins."]);
  expect(h.say(bob, "points")[0]).toStartWith("You have 90 Coins");
  expect(h.say(bob, "trade ada 1000")).toEqual(["You have only 90 Coins to trade."]);
  expect(h.say(ada, "GetPlayerPoints bob")[0]).toStartWith(`bob (${idText(record(h, bob))}): 90 Coins`);
});

test("the bank keeps points a pvp death takes from the wallet", () => {
  const rules = { ShopEnabled: true, ShopBank: true, ShopDeathLoss: "pvp", ShopDeathLossLeast: 0.5, ShopDeathLossMost: 0.5 };
  const { h, ada, me, at } = camp({ rules });
  const bob = survivor(h, "bob", { at: { x: at.x + 4, z: at.z }, gear: ["pistol"] });
  takeInHand(h, bob, id("pistol"));
  expect(until(h, () => bob.own.rounds > 0, 10)).toBe(true);
  h.say(ada, "AddPoints ada 1000");
  expect(h.say(ada, "deposit 400")).toEqual(["You banked 400 Points. You have 600 Points, and 400 in the bank."]);
  h.say(ada, `hurt ${(h.host.survival.value(me, V_HEALTH) - 1).toFixed(1)}`);
  look(h, bob, h.ent(ada));
  press(h, bob, BTN_PRIMARY);
  expect(until(h, () => me.dead, 5)).toBe(true);
  expect(h.say(ada, "points")[0]).toStartWith("You have 300 Points, and 400 in the bank.");
  expect(h.say(bob, "points")[0]).toStartWith("You have 300 Points");
});

test("a death by one's own hand takes nothing under pvp", () => {
  const { h, ada } = camp({ rules: { ShopEnabled: true, ShopDeathLoss: "pvp" } });
  h.say(ada, "AddPoints ada 1000");
  h.say(ada, "suicide");
  h.run(500);
  expect(h.say(ada, "points")[0]).toStartWith("You have 1,000 Points");
});

test("a closed shop says so", () => {
  const { h, ada } = camp();
  expect(h.say(ada, "points")).toEqual(["The shop is closed on this server."]);
});

test("a host sets the deposit fee, closes trade, and sends a death's points to nobody above a floor", () => {
  const rules = { ShopEnabled: true, ShopBank: true, ShopDepositFee: 0.1, ShopTrade: false, ShopDeathLoss: "any", ShopDeathLossLeast: 0.5, ShopDeathLossTo: "none", ShopDeathLossFloor: 200, ShopDeathLossWaitMinutes: 10 };
  const { h, ada } = camp({ rules });
  survivor(h, "bob", { cheats: false });
  h.say(ada, "AddPoints ada 1200");
  expect(h.say(ada, "deposit 100")).toEqual(["You banked 90 Points (a fee of 10 Points). You have 1,100 Points, and 90 in the bank."]);
  expect(h.say(ada, "trade bob 10")).toEqual(["Trading points is off on this server."]);
  h.say(ada, "suicide");
  h.run(500);
  expect(h.say(ada, "points")[0]).toStartWith("You have 650 Points, and 90 in the bank.");
});

test("a survivor below the level loses nothing, and stacked groups pay their sum", () => {
  const rules = { ShopEnabled: true, ShopDeathLoss: "any", ShopDeathLossLevel: 5, ShopRewardMinutes: 1, ShopRewardGroups: "Default=10, Vip=25", ShopRewardStack: true };
  const { h, ada } = camp({ rules });
  h.host.exec("Permissions.AddGroup Vip");
  expect(h.host.exec("Permissions.Add ada Vip")).not.toStartWith("denied");
  expect(h.say(ada, "points")[0]).toEndWith("Time played pays 35 Points in 2 min.");
  h.say(ada, "AddPoints ada 100");
  h.say(ada, "suicide");
  h.run(500);
  expect(h.say(ada, "points")[0]).toStartWith("You have 100 Points");
});
