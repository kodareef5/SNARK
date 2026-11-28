import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CHECK_MS_GROWING, CHECK_MS_STEADY, NEW_HIGH, memoryCheckDue } from "../../client/core/memory-check.ts";

// A GPU query blocks until the GPU has finished its queue: 30 to 60 ms on a busy GPU. Tests cannot import client/shell,
// so this reads gl.ts as text and checks that a frame makes no blocking call except the one out-of-memory check.
test("gl.ts makes no blocking GPU call in a frame except the one memory check", () => {
  const text = readFileSync(join(import.meta.dir, "../../client/shell/gl.ts"), "utf8");
  const init = text.slice(text.indexOf("  init(): void {"), text.indexOf("\n  }\n", text.indexOf("  init(): void {")));
  const rest = text.replace(init, "");
  const count = (s: string, re: RegExp): number => s.match(re)?.length ?? 0;
  expect(count(text, /\bgetBufferParameter\(/g)).toBe(0);
  expect(count(rest, /\bgl\.getParameter\(|this\.gl\.getParameter\(/g)).toBe(0);
  expect(count(text, /\bgetError\(\)/g)).toBe(1);
  expect(text).toMatch(/const error = asked \? gl\.getError\(\) : gl\.NO_ERROR;/);
  expect(text).toMatch(/const asked = memoryCheckDue\(caught && this\.askFrame === this\.serial - 1, /);
});

const MB = 1 << 20;

test("memory check: runs at once when the GPU is idle, never with nothing uploaded", () => {
  expect(memoryCheckDue(true, 0, 500 * MB, 500 * MB)).toBe(true);
  expect(memoryCheckDue(false, -1, 900 * MB, 0)).toBe(false);
});

test("memory check: busy GPU with memory use at a new high checks after 5 s", () => {
  const checked = 400 * MB, used = checked * NEW_HIGH + MB;
  expect(memoryCheckDue(false, CHECK_MS_GROWING - 1, used, checked)).toBe(false);
  expect(memoryCheckDue(false, CHECK_MS_GROWING, used, checked)).toBe(true);
  // Nothing has passed a check yet: any use is a new high.
  expect(memoryCheckDue(false, CHECK_MS_GROWING, MB, 0)).toBe(true);
});

test("memory check: busy GPU with memory use under an earlier high checks after 60 s", () => {
  const checked = 500 * MB;
  for (const used of [checked * 0.9, checked, checked * NEW_HIGH]) {
    expect(memoryCheckDue(false, CHECK_MS_GROWING * 4, used, checked)).toBe(false);
    expect(memoryCheckDue(false, CHECK_MS_STEADY, used, checked)).toBe(true);
  }
});
