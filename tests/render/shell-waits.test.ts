import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { firstView } from "../../client/core/after-draw.ts";
import { CHECK_MS_GROWING, NEW_HIGH, memoryCheckDue } from "../../client/core/memory-check.ts";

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

test("the near clear restores depth writes after blended far draws in flight", () => {
  const text = readFileSync(join(import.meta.dir, "../../client/shell/gl.ts"), "utf8");
  const far = text.indexOf("this.drawFarHalf(");
  const clear = text.indexOf("gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)", far);
  expect(far).toBeGreaterThan(0);
  expect(clear).toBeGreaterThan(far);
  expect(text.slice(far, clear)).toContain("this.set(false, false, false)");
});

test("rock draws use locations found before the shadow passes", () => {
  const source = readFileSync(join(import.meta.dir, "../../client/shell/rock-grain.ts"), "utf8");
  const draws = source.slice(source.indexOf("  choose("));
  expect(draws).toContain("uniform1f(");
  expect(draws).not.toMatch(/getUniformLocation\(|getProgramParameter\(/);
  expect(source.slice(0, source.indexOf("  choose("))).toContain('"uRockSpan"');
});

test("only rock setup waits for a fence between frames", () => {
  const source = readFileSync(join(import.meta.dir, "../../client/shell/rock-grain.ts"), "utf8");
  const frame = source.slice(source.indexOf("  frame("), source.indexOf("  choose("));
  expect(frame).toContain("getSyncParameter(this.fence, gl.SYNC_STATUS) !== gl.SIGNALED");
  expect(source).toContain("this.checking || (!this.atlas && this.passes.length)");
  expect(frame).toContain("!busy || this.deferred < SETUP_FRAMES");
  expect(frame).toContain("if (!query && (this.checking || !this.atlas)) return false");
  expect(frame).toContain("if (query && pending");
  expect(frame.indexOf("getSyncParameter")).toBeLessThan(frame.indexOf("gl.drawArrays"));
  expect(source.slice(source.indexOf("  afterDraw("), source.indexOf("  frame("))).toContain("gl.fenceSync(");
  expect(frame).toMatch(/this\.allocate\(anisotropy\);\s*return true;\s*}\s*if \(this.checking && !this.complete\(\)/);
  const renderer = readFileSync(join(import.meta.dir, "../../client/shell/gl.ts"), "utf8");
  expect(renderer.indexOf("this.rocks?.afterDraw()")).toBeGreaterThan(renderer.indexOf("this.toCanvas(p)"));
  expect(frame).not.toMatch(/gl\.(?:clientWaitSync|finish)\(/);
});

test("play waits for the splash to lift before accepting keys, touch or gamepads", () => {
  const shell = readFileSync(join(import.meta.dir, "../../client/shell/main.ts"), "utf8");
  const setup = shell.slice(0, shell.indexOf("const reveal = firstView("));
  expect(setup).toMatch(/root\.inert = true;\s*const enableInput = /);
  expect(setup).toMatch(/root\.inert = false;\s*bindInput\(canvas, app\);/);
  expect(setup.match(/.*enableInput\(\);/g)?.map((line) => line.trim())).toEqual(["if (tooled) enableInput();"]);
  expect(shell.match(/\bbindInput\(/g)).toHaveLength(1);
  expect(shell).toMatch(/splash\.classList\.add\("leaving"\);\s*enableInput\(\);/);
  expect(shell).toContain("if (!root.inert) app.gamepads(");
});

test("the splash can lift on the first draw without starting a timer", () => {
  const events: string[] = [];
  const draw = firstView(() => events.push("draw"), () => events.push("lift"), () => events.push("timer"));
  draw(true);
  draw(true);
  expect(events).toEqual(["draw", "lift"]);
});

test("the splash lifts once at readiness or ten seconds after the first draw", () => {
  for (const ready of [true, false]) {
    const events: string[] = [], timers: { run: () => void; ms: number }[] = [];
    const draw = firstView(() => events.push("draw"), (late) => events.push(late ? "timeout" : "ready"),
      (run, ms) => timers.push({ run, ms }));
    expect(timers).toHaveLength(0);
    draw(false);
    draw(false);
    expect(timers.map((timer) => timer.ms)).toEqual([10_000]);
    expect(events).toEqual(["draw"]);
    draw(ready);
    timers[0]!.run();
    expect(events).toEqual(["draw", ready ? "ready" : "timeout"]);
    draw(true);
    expect(events).toHaveLength(2);
  }
});

const MB = 1 << 20;
/** Half of tier high's 1536 MB budget. */
const SAFE = 768 * MB;

test("memory check: runs at once when the GPU is idle, never with nothing uploaded", () => {
  expect(memoryCheckDue(true, 0, 100 * MB, 100 * MB, SAFE)).toBe(true);
  expect(memoryCheckDue(false, -1, 900 * MB, 0, SAFE)).toBe(false);
});

test("memory check: a busy GPU under half the tier's budget is never checked on a timer", () => {
  // Loading a city: use at a new high every few seconds, nothing checked yet.
  for (const used of [60 * MB, 300 * MB, SAFE]) expect(memoryCheckDue(false, 600_000, used, 0, SAFE)).toBe(false);
});

test("memory check: busy GPU over half the budget with use at a new high checks after 5 s", () => {
  const checked = 800 * MB, used = checked * NEW_HIGH + MB;
  expect(memoryCheckDue(false, CHECK_MS_GROWING - 1, used, checked, SAFE)).toBe(false);
  expect(memoryCheckDue(false, CHECK_MS_GROWING, used, checked, SAFE)).toBe(true);
  // Nothing has passed a check yet: any use over the safe share is a new high.
  expect(memoryCheckDue(false, CHECK_MS_GROWING, SAFE + MB, 0, SAFE)).toBe(true);
});

test("memory check: a busy GPU whose use has passed a check is not checked again, however long it runs", () => {
  // Standing still in a city for ten minutes, textures swapping in and out: a check each minute was a 60 ms hitch.
  const checked = 1000 * MB;
  for (const used of [checked * 0.9, checked, checked * NEW_HIGH]) expect(memoryCheckDue(false, 600_000, used, checked, SAFE)).toBe(false);
});

test("memory check: from half the budget to all of it a busy GPU is checked four times at most", () => {
  let checked = 0, checks = 0;
  for (let used = SAFE; used <= 2 * SAFE; used += MB) {
    if (!memoryCheckDue(false, CHECK_MS_GROWING, used, checked, SAFE)) continue;
    checked = used;
    checks++;
  }
  expect(checks).toBeLessThanOrEqual(4);
  expect(checks).toBeGreaterThanOrEqual(2);
});
