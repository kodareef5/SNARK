import { expect, test } from "bun:test";
import { Advice } from "../../server/ee/advice.ts";
import type { Moment } from "../../shared/autopilot/index.ts";
import { rules } from "../kit/kit.ts";

const moment: Moment = {
  kind: "private-kind", key: "private-key", state: { name: "private-name", x: 3456789 },
  questions: { goal: { type: "choice", instructions: "private-text", criteria: { wood: "one", stone: "two" } } },
};
const answer = (confidence = .9) => ({
  goal: { type: "choice", choice: "wood", probabilities: { wood: .9, stone: .1 }, confidence },
});

test("Jev reports the first reply and aggregates picks across players once a minute", async () => {
  const lines: string[] = [];
  let now = 0;
  const ask = async () => ({ answers: answer(), model: "private-model", cost: .00001 });
  const advice = new Advice(rules({ SirEEJev: true }), ask, () => now, line => lines.push(line));
  const a = {}, b = {};
  const pick = (owner: object, local = "stone") => advice.pick(owner, owner === a ? 1234567 : 9876543, moment, "goal", local);
  expect(pick(a)).toBeNull();
  expect(lines).toEqual([]);
  now = 150;
  await Bun.sleep(1);
  expect(lines).toEqual([
    "Sir. EE Jev totals requests=1 replies=1 picks=0 changed=0 reused=0 failed=0 refused=0 avgMs=150 over800ms=0",
  ]);
  expect(pick(a)).toBe("wood");
  expect(pick(b, "wood")).toBeNull();
  now += 250;
  await Bun.sleep(1);
  expect(pick(b, "wood")).toBe("wood");
  now = 60_149;
  expect(pick(a)).toBe("wood");
  expect(lines.length).toBe(1);
  now++;
  expect(pick(b)).toBe("wood");
  expect(lines[1]).toBe("Sir. EE Jev totals requests=2 replies=2 picks=4 changed=3 reused=2 failed=0 refused=0 avgMs=200 over800ms=0");
  expect(lines.length).toBe(2);
});

test("A local refusal counts separately from a failed request and leaks no text", async () => {
  const lines: string[] = [];
  let now = 0;
  const config = rules({ SirEEJev: true, SirEECallsPerHour: 1, SirEEModelKey: "private-test-token" });
  const advice = new Advice(config, () => { throw Error("private-test-token\nprivate-provider"); }, () => now, line => lines.push(line));
  const pick = () => advice.pick({}, 1234567, moment, "goal", "stone");
  expect(pick()).toBeNull();
  now = 125;
  await Bun.sleep(1);
  expect(lines[0]).toContain("failed=1 refused=0 avgMs=125");
  now += 60_000;
  pick();
  now += 5;
  await Bun.sleep(1);
  expect(lines[1]).toContain("requests=1 replies=0 picks=0 changed=0 reused=0 failed=1 refused=1 avgMs=125");
  expect(lines.join(" ")).not.toMatch(/private|1234567|3456789|\n/);
});

test("A slow answer can help a later decision and low confidence stays local", async () => {
  let now = 0;
  const lines: string[] = [], owner = {};
  const advice = new Advice(rules({ SirEEJev: true }), m => answer(m.key === "low" ? .1 : .8), () => now, line => lines.push(line));
  const pick = (key: string) => advice.pick(owner, 1, { ...moment, key }, "goal", "stone");
  expect(pick("slow")).toBeNull();
  now = 930;
  expect(pick("slow")).toBeUndefined();
  await Bun.sleep(1);
  expect(lines[0]).toContain("avgMs=930 over800ms=1");
  expect(pick("slow")).toBe("wood");
  expect(pick("low")).toBeNull();
  await Bun.sleep(1);
  expect(pick("low")).toBeUndefined();
  expect(advice.totals).toMatchObject({ replies: 2, picks: 1, disagreements: 1, reused: 0, slow: 1 });
  expect(lines.length).toBe(1);
});

test("A busy server reports its first completion even if a refusal came first", async () => {
  let release!: () => void;
  const hold = new Promise<void>(done => { release = done; });
  const lines: string[] = [], a = {}, b = {}, reply = { answers: answer() };
  const ask = async () => { await hold; return reply; };
  const advice = new Advice(rules({ SirEEJev: true }), ask, () => 100, line => lines.push(line));
  const pick = (owner: object, id: number) => advice.pick(owner, id, moment, "goal", "stone");
  pick(a, 1);
  pick(b, 2);
  pick({}, 3);
  pick({}, 4);
  await Bun.sleep(1);
  expect(lines).toEqual([]);
  release();
  await Bun.sleep(1);
  expect(lines.length).toBe(1);
  expect(lines[0]).toContain("requests=3 replies=1");
  expect([pick(a, 1), pick(b, 2)]).toEqual(["wood", "wood"]);
  expect(advice.totals).toMatchObject({ replies: 3, failed: 0, refused: 1, reused: 0 });
});

test("Disabled advice stays silent", () => {
  const lines: string[] = [];
  const advice = new Advice(rules({ SirEEJev: false }), () => answer(), Date.now, line => lines.push(line));
  expect(advice.pick({}, 1, moment, "goal", "stone")).toBeUndefined();
  expect(advice.totals.calls).toBe(0);
  expect(lines).toEqual([]);
});
