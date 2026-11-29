// An audit says what it was made with, and two made with other clips are not compared as if they were alike.
import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { madeNow, readAudit, unlike, type Made } from "../../tools/decide/audit.ts";

const made: Made = { clips: 300, clipHash: 1234, art: "abc", revision: "r1" };

test("audits made with the same clips compare, whatever their revision", () => {
  expect(unlike(made, { ...made, revision: "r2" })).toBe("");
});

test("audits made with other clips, or one that does not say, are unlike", () => {
  expect(unlike(made, { ...made, clipHash: 99 })).toContain("clips differ");
  expect(unlike(null, made)).toContain("does not say");
});

test("an audit file is read with what it was made with, an older one without", () => {
  const dir = join(".cache/decide/test", `audit-${process.pid}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "new.json"), JSON.stringify({ made, scenes: [] }));
  writeFileSync(join(dir, "old.json"), JSON.stringify([]));
  expect(readAudit(join(dir, "new.json"))).toEqual({ made, scenes: [] });
  expect(readAudit(join(dir, "old.json"))).toEqual({ made: null, scenes: [] });
});

test("this process says how many clips it plays with and their hash", () => {
  const now = madeNow();
  expect(now.clips).toBeGreaterThan(0);
  expect(typeof now.clipHash).toBe("number");
});
