// The debug bar in a whole client on the harness: Shift+F3 fetches it and opens its drawer, the HUD stands over it, each tab
// lays out inside the drawer at the windows players have, the pointer goes between the drawer and the game, turning it
// off lets go of every hook, and a save arrives in a report store as a capture.

import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App } from "../../client/core/app.ts";
import type { AssetArrival } from "../../client/core/assets/port.ts";
import { BAR_H, type DebugBar } from "../../client/core/debug/debug.ts";
import { SpanFrame } from "../../client/core/debug/spans.ts";
import { KEY_DEBUG } from "../../client/core/debug/draw.ts";
import { EV_ERROR, EV_LONG, EV_STALL, EV_TASK, EV_TICK } from "../../client/core/debug/events.ts";
import { LOG_MOST, SOURCE_GAME, SOURCE_PAGE, SOURCE_SERVER } from "../../client/core/debug/log.ts";
import type { Answer, Picture } from "../../client/core/debug/port.ts";
import { C, FLAG_AFTER_SHOT, FLAG_SHOT } from "../../client/core/debug/ring.ts";
import { KEY_HOTBAR } from "../../client/core/ui/hud.ts";
import { textWidth } from "../../client/core/ui/nodes.ts";
import { LEVEL_ERROR } from "../../shared/debug.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { TickMeter } from "../../server/admin/meter.ts";
import { gaugesOf } from "../../server/admin/stats.ts";
import { serverState } from "../../server/debug.ts";
import { ReportStore } from "../../server/reports.ts";
import { fakePort, type FakePort } from "../fixtures/debug-port.ts";
import { Harness } from "../fixtures/net.ts";
import { corePackBytes } from "../fixtures/pack.ts";
import type { MenuScreen } from "../../client/core/ui/menu-screen.ts";

const pack = parsePack(corePackBytes());
const ROOT = join(import.meta.dir, "../..");

/**
 * A client on the harness whose frames are drawn as the shell draws them, at `w` by `h` points. `late` puts the frames
 * after it that many ms later, as a frame that took them would.
 */
function client(h: Harness, port: FakePort, w = 1280, ht = 720): { app: App; run: (ms: number) => void; size: (w: number, h: number) => void; late: (ms: number) => void } {
  const app = new App(h.join("dee", { latencyMs: 20 }, { manual: true }), h.reg, pack);
  app.debugPort = async () => port;
  let W = w, H = ht, lead = 0;
  const run = (ms: number): void => h.run(ms, (now) => {
    const p = app.frame(now + lead, W, H);
    if (p) app.drawn(p, 2, W, H, 0, 1);
  });
  return { app, run, size: (a, b) => void ((W = a), (H = b)), late: (ms) => void (lead += ms) };
}

/** Runs `ms` of frames a tenth of a second at a time, letting what the port answers come in between, as a browser does. */
async function play(run: (ms: number) => void, ms: number): Promise<void> {
  for (let t = 0; t < ms; t += 100) {
    run(Math.min(100, ms - t));
    await Bun.sleep(0);
  }
}

/** Frames until the bar has come and its port with it. */
async function barOf(app: App, run: (ms: number) => void): Promise<DebugBar> {
  for (let i = 0; i < 400 && !(app.ui.debug && app.ui.debug.port); i++) {
    run(20);
    await Bun.sleep(2);
  }
  expect(app.ui.debug?.port).not.toBeNull();
  return app.ui.debug!;
}

test("the bar is off at first, and Shift+F3 fetches it and opens its drawer", async () => {
  const h = new Harness({}, 1, 60, { dev: true }), { app, run } = client(h, fakePort());
  run(600);
  expect([app.ui.settings.debug, app.ui.debug]).toEqual([false, null]);
  expect(app.ui.frame.find(KEY_DEBUG)).toBeNull();
  app.key("ShiftLeft", true);
  app.key("F3", true);
  app.key("ShiftLeft", false);
  app.key("F3", false);
  expect(app.ui.settings.debug).toBe(true);
  const bar = await barOf(app, run);
  run(100);
  expect([bar.open, bar.holdsPointer, app.ui.wantsPointerLock]).toEqual([true, true, false]);
  // Shift+F3 again closes the drawer and keeps the bar, which keeps the pointer no more.
  app.key("ShiftLeft", true);
  app.key("F3", true);
  app.key("ShiftLeft", false);
  run(50);
  expect([app.ui.settings.debug, bar.open, app.ui.wantsPointerLock]).toEqual([true, false, true]);
});

test("with the bar on, each frame is timed and recorded and the HUD stands over the bar", async () => {
  const h = new Harness({}, 1, 60, { dev: true }), port = fakePort(), { app, run } = client(h, port);
  app.ui.settings.debug = true;
  const bar = await barOf(app, run);
  run(3000);
  // The pictures come once their promises settle.
  await Bun.sleep(5);
  expect(app.probe).toBe(bar.spans);
  expect(app.session.tap).toBe(bar.net);
  expect(bar.spans.rows).toBeGreaterThan(100);
  expect(bar.perf.rows).toBeGreaterThan(100);
  expect(bar.net.bytesIn).toBeGreaterThan(0);
  // A picture every two seconds, kept as the port made them.
  expect(bar.shots!.shots.length).toBeGreaterThanOrEqual(1);
  const f = app.ui.frame, hotbar = f.find(KEY_HOTBAR)!;
  expect(hotbar.y + hotbar.h).toBeLessThanOrEqual(f.height - BAR_H + 0.01);
  // A line the page logged reaches the bar's log, and an error counts on the bar.
  port.queued.push({ at: app.nowMs, level: LEVEL_ERROR, text: "a page error" });
  run(300);
  const out: { text: string }[] = [];
  bar.log.read(out as never, 1 << SOURCE_PAGE, LEVEL_ERROR, 10);
  expect(out.map((l) => l.text)).toEqual(["a page error"]);
});

test("each tab lays out inside the drawer and the bar at the windows players have", async () => {
  const h = new Harness({}, 1, 60, { dev: true }), { app, run, size } = client(h, fakePort());
  run(600);
  app.session.text("enablecheats");
  app.ui.settings.debug = true;
  const bar = await barOf(app, run);
  run(2500);
  await Bun.sleep(5);
  // Each tab's chosen state too: a second on the timeline, an event's frame, a log line read whole, a picture opened.
  const chosen = (on: boolean): void => {
    const [timeline, , , log, shots] = bar.tabs as unknown as Record<string, unknown>[];
    timeline!["chosen"] = on ? Math.floor(app.nowMs / 1000) - 1 : -1;
    bar.chosenSpans = on ? bar.spans.read(bar.spans.row(0), new SpanFrame()) : null;
    bar.chosenAt = on ? app.nowMs : -1;
    const lines: unknown[] = [];
    bar.log.read(lines as never, 7, 0, 1);
    log!["open"] = on ? (lines[0] ?? null) : null;
    shots!["opened"] = on ? (bar.shots!.shots[0]?.at ?? -1) : -1;
  };
  bar.line(0, 3, "a long line, as an error that comes with its stack: ".repeat(8));
  for (const [w, ht, on] of [[1280, 720, false], [1920, 1080, false], [2560, 1080, false], [1024, 768, false], [844, 390, false], [390, 844, false], [1280, 720, true], [844, 390, true], [390, 844, true]] as const) {
    size(w, ht);
    chosen(on);
    for (let t = 0; t < bar.tabs.length; t++) {
      bar.show(t);
      run(40);
      const f = app.ui.frame, where = `${bar.tabs[t]!.name} at ${w}x${ht}${on ? ", chosen" : ""}`;
      const ours = f.nodes.slice(0, f.count).filter((n) => n.key >= KEY_DEBUG && n.key < KEY_DEBUG + 4000);
      expect(ours.length, where).toBeGreaterThan(10);
      const page = f.diagnosticPage;
      for (const n of ours) {
        expect(n.x >= -0.01 && n.y >= -0.01 && n.x + n.w <= f.width + 0.01 && n.y + n.h <= (page?.bottom && n.key < KEY_DEBUG+page.end-page.start ? page.bottom : f.height) + 0.01, `${where}: ${n.key} "${n.text}" at ${n.x},${n.y} ${n.w}x${n.h}`).toBe(true);
        if (n.text && n.kind === 1) expect(textWidth(n.text, n.style), `${where}: "${n.text}"`).toBeLessThanOrEqual(n.w + 0.01);
      }
      // The drawer is the first node and the bar's strip comes after the tab's: the tab's nodes stand inside the drawer.
      const drawer = ours[0]!, strip = page ? page.end-page.start : ours.findIndex((n) => n.y >= drawer.y + drawer.h - 0.5 && n.w >= f.width - 0.5);
      expect(strip, where).toBeGreaterThan(0);
      for (const n of ours.slice(1, strip)) expect(n.y >= drawer.y - 0.01 && n.y + n.h <= drawer.y + drawer.h + 0.5, `${where}: ${n.key} "${n.text || n.label}" at ${n.x},${n.y} ${n.w}x${n.h} past the drawer ${drawer.y}..${drawer.y + drawer.h}`).toBe(true);
    }
  }
});

test("log and shots scroll their whole drawer while the strip stays in place", async () => {
  const h = new Harness({}, 1, 60), {app,run} = client(h,fakePort(),390,844);
  app.ui.settings.debug = true;
  const bar = await barOf(app,run), f = app.ui.frame;
  for(let i=0;i<LOG_MOST;i++) bar.log.add(i,SOURCE_PAGE,LEVEL_ERROR,`Diagnostic ${i}`);
  bar.show(bar.tabs.findIndex(t=>t.name==="Log"));
  run(40);
  expect(f.diagnosticPage?.id).toBe("debug-log");
  expect(bar.wheel(3)).toBe(false);
  const rows = () => f.nodes.slice(f.diagnosticPage!.start,f.diagnosticPage!.end);
  expect(rows().some(n=>n.text==="Diagnostic 1999")).toBe(true);
  const strip = () => f.nodes.slice(f.diagnosticPage!.end,f.count).find(n=>n.label==="Download a debug ZIP")!;
  const fixedY=strip().y;
  const bottom=()=>f.diagnosticPage!.bottom+f.diagnosticPage!.clearance-f.height;
  f.diagnosticPage!.onScroll!(bottom());run(50);
  expect(rows().length).toBeLessThan(200);
  const first=rows().find(n=>n.interactive && n.label.endsWith(" · Diagnostic 0"))!;
  expect(first).toBeDefined();
  expect(strip().y).toBe(fixedY);
  app.pointer(0,first.key,first.x,first.y,0);run(40);
  expect(rows().filter(n=>n.text==="Diagnostic 0")).toHaveLength(2);
  await play(run,2400);
  const ring=bar.shots!;
  for(let i=1;i<85;i++) {
    ring.ask("Photo "+i);
    ring.take(app.nowMs+ring.limits.every*i,i);
  }
  await Bun.sleep(5);
  bar.show(bar.tabs.findIndex(t=>t.name==="Shots"));run(50);
  expect(f.diagnosticPage?.id).toBe("debug-shots");
  expect(bar.wheel(2)).toBe(false);
  expect(rows().some(n=>n.label.includes("Photo 84"))).toBe(true);
  f.diagnosticPage!.onScroll!(bottom());run(50);
  const old=rows().find(n=>n.interactive && n.label.endsWith("Photo 1"))!;
  expect(old).toBeDefined();
  app.pointer(0,old.key,old.x,old.y,0);run(50);
  expect(rows().some(n=>n.text==="‹ Grid")).toBe(true);
  const back=rows().find(n=>n.text==="‹ Grid")!;
  app.pointer(0,back.key,back.x,back.y,0);run(50);
  expect(f.diagnosticPage!.scrollRequest).toBeGreaterThan(0);
  expect(strip().y).toBe(fixedY);
  const resume=f.nodes.slice(f.diagnosticPage!.end,f.count).find(n=>n.label==="Return control to the world")!;
  app.pointer(0,resume.key,resume.x,resume.y,0);run(50);
  expect([bar.open,bar.holdsPointer,f.diagnosticPage]).toEqual([true,false,null]);
});

test("Outside dismisses diagnostics and Play keeps its readings on screen", async () => {
  const h = new Harness({}, 1, 60, { dev: true }), { app, run } = client(h, fakePort());
  app.ui.settings.debug = true;
  const bar = await barOf(app, run);
  bar.show(0);
  run(50);
  app.ui.clickWorld();
  expect([bar.open, bar.holdsPointer, app.ui.settings.debug]).toEqual([false, false, true]);
  bar.show(0);
  run(50);
  const play = app.ui.frame.nodes.slice(0, app.ui.frame.count).find(n => n.label === "Return control to the world")!;
  app.pointer(0, play.key, play.x, play.y, 0);
  expect([bar.open, bar.holdsPointer]).toEqual([true, false]);
  // The browser lets the lock go on Escape; the drawer takes the pointer and the menu stays shut.
  app.ui.escaped();
  expect([bar.holdsPointer, app.ui.screen<MenuScreen>("menu").menu]).toEqual([true, false]);
  // Escape again, with the pointer free, shuts the drawer.
  app.key("Escape", true);
  expect([bar.open, app.ui.screen<MenuScreen>("menu").menu]).toEqual([false, false]);
  // With the drawer shut, Escape is the menu's again.
  app.ui.escaped();
  expect(app.ui.screen<MenuScreen>("menu").menu).toBe(true);
});

test("a press on a tab opens it, and on the open tab shuts the drawer", async () => {
  const h = new Harness({}, 1, 60, { dev: true }), { app, run } = client(h, fakePort());
  app.ui.settings.debug = true;
  const bar = await barOf(app, run);
  run(50);
  const tab = (name: string): number => app.ui.frame.nodes.slice(0, app.ui.frame.count).find((n) => n.key >= KEY_DEBUG && n.label === name)!.key;
  const sounds: string[] = [];
  app.ui.hear = cue => sounds.push(cue);
  app.pointer(2, tab("Audio"), 0, 0, 0);
  app.pointer(0, tab("Network"), 0, 0, 0);
  expect(sounds).toEqual([]);
  run(30);
  expect([bar.open, bar.tabs[bar.tab]!.name]).toEqual([true, "Network"]);
  app.pointer(0, tab("Network"), 0, 0, 0);
  run(30);
  expect(bar.open).toBe(false);
});

test("turning debug off detaches its hooks and starts the next recording empty", async () => {
  const h = new Harness({}, 1, 60, { dev: true }), port = fakePort(), { app, run } = client(h, port);
  const steps: string[] = [];
  port.start = () => steps.push("start");
  port.stop = saving => steps.push(saving ? "saving" : "stop");
  port.passCpu = on => { steps.push(on ? "time" : "release"); return null; };
  port.gpu = mode => { if (!mode) steps.push("untimed"); return false; };
  app.ui.settings.debug = true;
  const bar = await barOf(app, run);
  run(200);
  await Bun.sleep(0);
  const image = bar.imageOf(3, { width: 1, height: 1, data: new Uint8ClampedArray(4), version: 1 });
  const parts = app["parts"].length;
  bar.line(SOURCE_GAME, LEVEL_ERROR, "old error");
  expect(bar.shots!.shots.length).toBeGreaterThan(0);
  app.ui.settings.debug = false;
  run(100);
  expect([app.probe, app.session.tap, app.ui.frame.find(KEY_DEBUG)]).toEqual([null, null, null]);
  expect(app["parts"].length).toBe(parts);
  expect([app.ui.debug, app.ui.frame.images[image], bar.requests]).toEqual([null, null, null]);
  expect(bar.shots!.shots).toHaveLength(0);
  expect(port.dropped).toEqual(port.taken);
  bar.stop();
  expect(steps).toEqual(["start", "time", "release", "untimed", "stop"]);
  const rows = bar.spans.rows;
  run(200);
  expect(bar.spans.rows).toBe(rows);
  app.ui.settings.debug = true;
  const next = await barOf(app, run);
  run(100);
  expect(app.probe).toBe(next.spans);
  expect(app.session.tap).toBe(next.net);
  expect(next.spans.rows).toBeGreaterThan(0);
  expect(next.net).not.toBe(bar.net);
  expect(next.recordingFrom).toBeGreaterThan(bar.recordingFrom);
  expect(next.log.since(1 << SOURCE_GAME, LEVEL_ERROR)).toBe(0);
  expect(bar.spans.rows).toBe(rows);
});

test("a late port keeps socket counts, times the GPU and retries missing names", async () => {
  const h = new Harness(), port = fakePort(), { app, run, late } = client(h, port);
  const pending = Promise.withResolvers<FakePort>(), asked = Promise.withResolvers<void>();
  app.debugPort = () => { asked.resolve(); return pending.promise; };
  let calls = 0;
  const get = port.get;
  port.get = async path => {
    if (++calls === 1) throw new Error("offline");
    return get(path);
  };
  const page = port.page;
  let reads = 0, errors = 10;
  port.page = () => { reads++; return page(); };
  port.glErrors = () => errors;
  app.ui.settings.debug = true;
  run(300);
  await asked.promise;
  run(300);
  const bar = app.ui.debug!, start = bar.recordingFrom, bytes = bar.net.bytesIn, net = bar.net;
  expect(bytes).toBeGreaterThan(0);
  pending.resolve(port);
  await Bun.sleep(0);
  errors++;
  await play(run, 100);
  expect(bar.net).toBe(net);
  expect(bar.net.bytesIn).toBeGreaterThan(bytes);
  expect([bar.recordingFrom, reads, bar.log.since(1 << SOURCE_GAME, LEVEL_ERROR)]).toEqual([start, 1, 1]);
  expect(bar.events.list.filter(e => e.kind === EV_ERROR).map(e => e.cause)).toEqual(["1 WebGL error"]);
  expect([calls, bar.names]).toEqual([1, null]);
  late(4100);
  await play(run, 50);
  expect(calls).toBe(2);
  expect(bar.names?.CMD).toBeDefined();
});

test("a port that arrives after disable leaves the next recording alone", async () => {
  const h = new Harness(), port = fakePort(), { app, run } = client(h, port);
  const pending = Promise.withResolvers<FakePort>(), asked = Promise.withResolvers<void>();
  let starts = 0, stops = 0;
  port.start = () => starts++;
  port.stop = () => stops++;
  app.debugPort = () => { asked.resolve(); return pending.promise; };
  app.ui.settings.debug = true;
  run(300);
  await asked.promise;
  const old = app.ui.debug!;
  app.ui.settings.debug = false;
  run(50);
  app.debugPort = async () => fakePort();
  app.ui.settings.debug = true;
  const next = await barOf(app, run);
  pending.resolve(port);
  await Bun.sleep(0);
  run(50);
  expect([starts, stops, old.port]).toEqual([0, 1, null]);
  expect(app.session.tap).toBe(next.net);
});

test("losing admin clears private readings and ignores a late poll", async () => {
  const h = new Harness(), port = fakePort(), { app, run } = client(h, port);
  const pending = Promise.withResolvers<Answer>();
  let calls = 0;
  port.post = async () => ++calls === 1 ? pending.promise : { status: 404, text: "" };
  run(500);
  app.ui.settings.debug = true;
  const bar = await barOf(app, run);
  app.session.admin = true;
  bar.show(bar.tabs.findIndex(t => t.name === "Server"));
  run(50);
  expect(calls).toBe(1);
  const state = serverState(h.host, new TickMeter(() => gaugesOf(h.host)), h.client(app.session)!, Date.now(), false);
  state.long = [{ tick: 300, at: port.origin + app.nowMs, ms: 75, late: 2, parts: [], counts: [], gap: [], whose: "own", text: "private" }];
  const answer = { lines: [{ seq: 1, at: port.origin + app.nowMs, tick: 300, level: LEVEL_ERROR, text: "private" }], next: 2, server: state };
  bar.answer(answer);
  const tick = bar.events.list.find(e => e.kind === EV_TICK)!;
  bar.choose(tick.at, tick);
  bar.touch();
  run(30);
  expect(bar.log.since(1 << SOURCE_SERVER, LEVEL_ERROR)).toBe(1);
  app.session.admin = false;
  run(30);
  expect(bar.tabs[bar.tab]!.name).toBe("Timeline");
  expect([bar.chosenEvent, bar.server, bar.serverBefore]).toEqual([null, null, null]);
  expect(bar.log.since(1 << SOURCE_SERVER, LEVEL_ERROR)).toBe(0);
  expect(bar.events.list.some(e => e.kind === EV_TICK)).toBe(false);
  app.session.admin = true;
  run(50);
  pending.resolve({ status: 200, text: JSON.stringify(answer) });
  await Bun.sleep(0);
  expect(calls).toBe(2);
  expect(bar.server).toBeNull();
  expect(bar.log.read([], 1 << SOURCE_SERVER, 0, 1)).toBe(0);
});

test("a pending picture leaves stalls visible and a save reads the last frame once", async () => {
  const h = new Harness(), port = fakePort(), { app, run, late } = client(h, port);
  const pending = Promise.withResolvers<Picture>(), take = port.shot;
  port.shot = (wide, quality) => ({ ...take(wide, quality), picture: pending.promise });
  app.ui.settings.debug = true;
  const bar = await barOf(app, run);
  run(300);
  late(380);
  run(60);
  expect(bar.events.list.some(e => e.kind === EV_STALL && e.size > 380)).toBe(true);
  late(12000);
  run(30);
  expect(port.taken).toHaveLength(1);
  const rows = bar.perf.frames(0, app.nowMs);
  expect(rows.filter(r => r[C.flags + 1]! & FLAG_AFTER_SHOT)).toHaveLength(1);
  pending.resolve(port.taken[0]!);
  await Bun.sleep(0);
  expect(bar.shots!.making).toBe(0);
  port.shot = take;
  const taken = port.taken.length;
  bar.save("", true);
  port.queued.push({ at: app.nowMs, level: LEVEL_ERROR, text: "last frame" });
  run(1);
  app.ui.settings.debug = false;
  run(50);
  await Bun.sleep(0);
  expect(port.taken.length - taken).toBe(1);
  const capture = port.downloads[0]!;
  expect(capture.fields.get("log")).toContain("last frame");
  const perf = JSON.parse(capture.fields.get("perf")!), last = perf.frames.at(-1);
  expect(last[0]).toBe(perf.window.to);
  expect(last[1 + C.flags] & FLAG_SHOT).toBe(FLAG_SHOT);
  expect(capture.pictures.map(p => p.w)).toEqual([640, 1280]);
});

test("a player can download the debug capture on a narrow screen without reporting", async () => {
  const build = { commit: "badc0ffee0".repeat(4), clean: false, wire: 3000000001 };
  const h = new Harness({}, 1, 60), port = { ...fakePort(), build }, { app, run } = client(h, port, 390, 844);
  port.get = async () => ({ status: 404, text: "" });
  app.ui.settings.debug = true;
  const bar = await barOf(app, run);
  await play(run, 2200);
  expect(app.session.admin).toBe(false);
  bar.line(SOURCE_PAGE, LEVEL_ERROR, "page marker");
  bar.line(SOURCE_SERVER, LEVEL_ERROR, "private server marker");
  bar.events.note(app.nowMs, EV_TICK, 100, "private server marker");
  bar.chosenEvent = bar.events.list.at(-1)!;
  bar.chosenAt = app.nowMs;
  const controls = app.ui.frame.nodes.slice(0, app.ui.frame.count).filter((n) => n.key >= KEY_DEBUG);
  const zip = controls.find((n) => n.label === "Download a debug ZIP")!;
  expect(controls.some((n) => n.text === "Upload")).toBe(false);
  expect(controls.filter((n) => n.label === "Timeline").every((n) => n.x + n.w <= zip.x)).toBe(true);
  app.pointer(0, zip.key, 0, 0, 0);
  await play(run, 200);
  expect(port.posted).toEqual([]);
  const capture = port.downloads[0]!;
  expect(capture.name).toMatch(/^snark-debug-.*-badc0ffee0-dirty\.zip$/);
  expect([...capture.fields.keys()]).toEqual(["report", "perf", "log", "events", "net", "assets"]);
  expect(capture.fields.get("log")).toContain("page marker");
  expect([...capture.fields.values()].join("")).not.toContain("private server marker");
  expect(capture.pictures.length).toBeGreaterThan(1);
  expect(port.dropped).toContain(capture.pictures.at(-1)!);
  const report = JSON.parse(capture.fields.get("report")!);
  expect(report.build).toEqual(build);
  expect(report.shots).toHaveLength(capture.pictures.length);
  // This browser has no timer queries, so the record does not say how the GPU was timed.
  expect(JSON.parse(capture.fields.get("perf")!).summary.gpu).toEqual({ frames: 0, middle: 0, p95: 0, worst: 0 });
});

test("three slow frames merge into one lag event, and the capture counts them by cause", async () => {
  const h = new Harness({}, 1, 60), port = fakePort(), { app, run, late } = client(h, port);
  app.ui.settings.debug = true;
  const bar = await barOf(app, run);
  let pageMs = bar.spans.now();
  bar.spans.now = () => pageMs;
  await play(run, 2500);
  // No pictures, so no slow frame is left out for being beside one.
  bar.shots!.paused = true;
  await play(run, 100);
  // Each slow frame spends 60 ms in the dash. The second delay is longest.
  let delay = 70;
  const dash = app["dash"], step = dash.step.bind(dash);
  let slow = false;
  dash.step = (f: Parameters<typeof step>[0]) => {
    if (slow) {
      slow = false;
      pageMs += 60;
      late(delay);
    }
    step(f);
  };
  for (let i = 0; i < 3; i++) {
    delay = i === 1 ? 95 : 70;
    slow = true;
    await play(run, 100);
  }
  const merged = bar.events.list.filter((e) => e.kind === EV_LONG);
  expect(merged.map((e) => e.count)).toEqual([3]);
  const group = merged[0]!;
  bar.choose(group.at, group);
  expect(bar.chosenAt).toBeGreaterThan(group.at);
  expect(bar.chosenAt).toBeLessThan(group.end);
  bar.show(0);
  await play(run, 50);
  // The timeline's row shows the count by cause in place of the worst frame's cause alone.
  const rows = app.ui.frame.nodes.slice(0, app.ui.frame.count).filter((n) => n.key >= KEY_DEBUG).map((n) => n.text);
  expect(rows.some((t) => /^3× app › .*dash \d+(\.\d)? ms/.test(t))).toBe(true);
  bar.save("", true);
  await play(run, 200);
  const saved = JSON.parse(port.downloads[0]!.fields.get("events")!).events.find((e: { kind: string }) => e.kind === "long frame");
  expect(saved.count).toBe(3);
  expect(saved.worstAt).toBe(Math.round(bar.chosenAt - bar.recordingFrom));
  expect(saved.causes).toEqual([{ slot: expect.stringMatching(/\bdash$/), count: 3, ms: expect.any(Number), frame: expect.any(Number) }]);
  expect(saved.causes[0].ms).toBeGreaterThan(55);
  expect(saved.causes[0].frame).toBeGreaterThan(80);
});

test("asset requests are logged while the bar records with the Assets tab shut, and a capture lists them", async () => {
  const h = new Harness({}, 1, 60), port = fakePort(), { app, run } = client(h, port);
  app.ui.settings.debug = true;
  const bar = await barOf(app, run);
  await play(run, 500);
  const r = app.scene!.assets.residency, log = bar.requests!;
  expect([bar.open, r.log === log, bar.requestLog(r) === log]).toEqual([false, true, true]);
  // Three requests as the residency reports them: a model level from the network, a texture from disk, a failed level.
  const texture = r["texBase"] as number, at = app.nowMs, generation = (slot: number): number => (r["generation"] as Uint32Array)[slot]!;
  const arrival = (slot: number, more: Partial<AssetArrival>): AssetArrival => ({ slot, generation: generation(slot), data: new Uint8Array(4), fail: 0, fetched: 0, cached: 0, memory: 0, disk: 0, ...more });
  log.asked(r, 0, -1, 0, at - 400);
  log.came(0, arrival(0, { fetched: 5000, took: 12.5 }), at - 340, false);
  log.sent(0, at - 320, true);
  log.asked(r, texture, -1, 1, at - 300);
  log.came(texture, arrival(texture, { cached: 800, disk: 800 }), at - 290, false);
  log.asked(r, 1, -1, 0, at - 200);
  log.came(1, arrival(1, { data: null, fail: 1 }), at - 100, false);
  bar.save("", true);
  await play(run, 200);
  const assets = JSON.parse(port.downloads[0]!.fields.get("assets")!);
  expect([assets.logged, assets.window.from]).toEqual([3, 0]);
  expect(assets.requests.map((q: Record<string, unknown>) => [q.for, q.why, q.status, q.from, q.bytes, q.ms, q.doneMs, q.workerMs])).toEqual([
    ["level", "level", "done", "network", 5000, 60, 80, 12.5], ["texture", "first step", "arrived", "disk", 800, 10, undefined, undefined], ["level", "level", "failed", "", 0, 100, undefined, undefined],
  ]);
  expect(assets.requests[0].at).toBe(Math.round(at - 400 - bar.recordingFrom));
  expect(assets.requests.every((q: { name: string }) => q.name.length > 0)).toBe(true);
  // Turned off, the bar detaches its log from the residency.
  app.ui.settings.debug = false;
  run(100);
  expect([r.log, bar.requests]).toEqual([null, null]);
});

test("an admin's local ZIP includes the server's log lines, its tick events and its state", async () => {
  const h = new Harness({}, 1, 60, { dev: true }), port = fakePort(), { app, run } = client(h, port);
  // A GPU that is not Apple's answers a timer query per pass.
  port.gpu = (_mode, out) => ((out[0] = 2), (out[1] = 3), true);
  run(600);
  app.session.text("enablecheats");
  app.ui.settings.debug = true;
  const bar = await barOf(app, run);
  await play(run, 1500);
  expect(app.session.admin).toBe(true);
  // The server's answer to the bar's poll: one log line, one long tick, and its state.
  const state = serverState(h.host, new TickMeter(() => gaugesOf(h.host)), h.server.clients.find((c) => c !== null)!, Date.now(), false);
  state.long = [{ tick: 900, at: port.origin + app.nowMs - 300, ms: 61, late: 2, parts: [], counts: [], gap: [], whose: "own", text: "creatures 55 ms" }];
  bar.answer({ lines: [{ seq: 1, at: port.origin + app.nowMs - 200, tick: 900, level: LEVEL_ERROR, text: "server log marker" }], next: 2, server: state });
  await play(run, 100);
  bar.save("", true);
  await play(run, 200);
  expect(port.posted.filter((p) => p.path === "__report")).toEqual([]);
  const capture = port.downloads[0]!, read = (name: string) => JSON.parse(capture.fields.get(name)!);
  expect(read("log").lines.filter((l: { source: string }) => l.source === "server").map((l: { text: string }) => l.text)).toEqual(["server log marker"]);
  expect(read("events").events.filter((e: { kind: string }) => e.kind === "server tick").map((e: { size: number; cause: string }) => [e.size, e.cause])).toEqual([[61, "tick 900, own: creatures 55 ms"]]);
  const server = read("server");
  expect(Object.keys(server).sort()).toEqual(["at", "bodies", "connection", "got", "long", "memory", "parts", "survivor", "ticks", "world"]);
  expect([server.at, server.long.length, server.parts.names.length > 0, server.memory.rss > 0]).toEqual([state.at, 1, true, true]);
  // `got` is when the bar got the state, inside the capture.
  expect(server.got).toBeGreaterThan(0);
  expect(server.got).toBeLessThanOrEqual(read("report").ms);
  expect(read("perf").summary.gpu).toMatchObject({ middle: 5, timed: "passes" });
  expect(read("perf").summary.gpu.overReads).toBeUndefined();
});

test("a capture holds the governor's steps and says an Apple GPU was timed by one whole-frame query", async () => {
  const h = new Harness({}, 1, 60), port = fakePort(), { app, run } = client(h, port);
  port.page = () => ({ browser: "test", card: "ANGLE (Apple, ANGLE Metal Renderer: Apple M5, Unspecified Version)", format: "rgba", display: 1 });
  // The whole frame's query reads 25 ms.
  const modes: number[] = [];
  port.gpu = (mode, out) => (modes.push(mode), (out[0] = 25), true);
  app.ui.settings.debug = true;
  const bar = await barOf(app, run);
  await play(run, 1000);
  const stepAt = app.nowMs - 400;
  app.governor.steps.push({ at: stepAt, level: 1, name: "levels", why: "21 ms a frame" });
  bar.save("", true);
  await play(run, 200);
  const capture = port.downloads[0]!, report = JSON.parse(capture.fields.get("report")!), perf = JSON.parse(capture.fields.get("perf")!);
  expect(report.governor).toMatchObject({ level: app.governor.level, display: expect.any(Number), paced: 0, moved: 0, clock: expect.stringContaining("frame clock") });
  // A step's time counts from the capture's start, like the events' times.
  expect(report.governor.steps).toEqual([{ at: Math.round(stepAt - bar.recordingFrom), level: 1, name: "levels", why: "21 ms a frame" }]);
  expect(report.governor.steps[0].at).toBeGreaterThan(0);
  expect(modes.every((m) => m === 1)).toBe(true);
  expect(perf.summary.gpu).toMatchObject({ middle: 25, timed: "frame", overReads: true, note: expect.stringContaining("not the frame's cost") });
});

test("a source-only client leaves its build unknown when the server has a sidecar", async () => {
  const port = fakePort(), h = new Harness({}, 1, 60), { app, run } = client(h, port);
  const served = { commit: "ab".repeat(20), clean: true, wire: 2101, at: "2026-11-27T12:00:00Z" };
  const reads: string[] = [];
  port.get = async (path) => {
    reads.push(path);
    return path === "build.json" ? { status: 200, text: JSON.stringify(served) } : { status: 404, text: "" };
  };
  app.ui.settings.debug = true;
  const bar = await barOf(app, run);
  await play(run, 100);
  bar.save("", true);
  await play(run, 100);
  expect(reads).not.toContain("build.json");
  expect(JSON.parse(port.downloads[0]!.fields.get("report")!).build).toBeUndefined();
});

test("a save arrives in a report store as a capture an agent can read", async () => {
  const dir = mkdtempSync(join(tmpdir(), "snark-capture-"));
  try {
    const store = new ReportStore({ dir, root: ROOT, clientDir: dir, map: { id: "proving" } });
    const h = new Harness({}, 1, 60, { dev: true }), port = fakePort((req) => store.answer(req, { sender: () => ({ name: "dee", admin: true }), facts: () => ({}) }));
    const { app, run } = client(h, port);
    run(600);
    app.session.text("enablecheats");
    app.ui.settings.debug = true;
    const bar = await barOf(app, run);
    await play(run, 5000);
    expect(app.session.admin).toBe(true);
    app.ui.chat.local!("debug save the kerb floats here");
    for (let i = 0; i < 400 && !bar.saved.startsWith("saved") && !bar.saved.startsWith("not"); i++) {
      run(20);
      await Bun.sleep(2);
    }
    expect(bar.saved).toMatch(/^saved capture 1 \(\d+ pictures\)$/);
    const folder = join(dir, "0001"), files = readdirSync(folder);
    expect(files).toEqual(expect.arrayContaining(["report.md", "report.json", "perf.json", "events.json", "log.json", "net.json", "assets.json", "server.json", "shot-01.jpg"]));
    const report = JSON.parse(readFileSync(join(folder, "report.json"), "utf8"));
    expect([report.kind, report.text[0].line, report.shots.at(-1).w]).toEqual(["capture", "the kerb floats here", 1280]);
    expect(report.shots.length).toBe(files.filter((f) => /^shot-\d+\.jpg$/.test(f)).length);
    const perf = JSON.parse(readFileSync(join(folder, "perf.json"), "utf8"));
    expect(perf.spans.names).toEqual(expect.arrayContaining(["frame", "app", "build", "near store"]));
    expect(perf.frames.length).toBeGreaterThan(200);
    const net = JSON.parse(readFileSync(join(folder, "net.json"), "utf8"));
    expect(net.categories.map((c: { name: string }) => c.name)).toEqual(expect.arrayContaining(["player", "bodies"]));
    expect(readFileSync(join(folder, "report.md"), "utf8")).toContain("## What happened");
    // The chat says it, as the owner sees it.
    expect(app.ui.chat.lines.some((l) => l.text.startsWith("Debug bar: saved capture 1"))).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("one hitch tells one story: on the timeline, in the Frame tab, in its picture and in the capture", async () => {
  const dir = mkdtempSync(join(tmpdir(), "snark-capture-"));
  try {
    const store = new ReportStore({ dir, root: ROOT, clientDir: dir, map: { id: "proving" } });
    const h = new Harness({}, 1, 60, { dev: true }), port = fakePort((req) => store.answer(req, { sender: () => ({ name: "dee", admin: true }), facts: () => ({}) }));
    const { app, run, late } = client(h, port);
    run(600);
    app.session.text("enablecheats");
    app.ui.settings.debug = true;
    const bar = await barOf(app, run);
    let pageMs = bar.spans.now();
    bar.spans.now = () => pageMs;
    await play(run, 5000);
    // Advance the span clock inside the dash and the frame clock on the following frame.
    const dash = app["dash"], step = dash.step.bind(dash);
    let slow = true;
    dash.step = (f: Parameters<typeof step>[0]) => {
      if (slow) {
        slow = false;
        pageMs += 60;
        late(70);
      }
      step(f);
    };
    run(50);
    // Then a browser's long task, apart from it, close behind.
    port.tasks.push([1, 90]);
    await play(run, 100);
    const own = app.session.own, there = [own.x, own.y, own.z];
    const hitch = bar.events.list.find((e) => e.kind === EV_LONG)!;
    expect(hitch.cause).toMatch(/\bdash\b/);
    expect(bar.events.list.filter((e) => e.kind === EV_TASK).map((e) => [e.size, e.cause])).toEqual([[90, "the main thread was busy"]]);
    // A block on, and half a minute later the moment is chosen on the timeline.
    app.session.text(`tp ${Math.round(own.x + 150)} ${Math.round(own.z)}`);
    await play(run, 30_000);
    expect(Math.hypot(own.x - there[0]!, own.z - there[2]!)).toBeGreaterThan(100);
    bar.show(0);
    await play(run, 50);
    const shown = () => app.ui.frame.nodes.slice(0, app.ui.frame.count).filter((n) => n.key >= KEY_DEBUG);
    const row = shown().find((n) => n.text === "long frame")!;
    app.pointer(0, row.key, 0, 0, 0);
    await play(run, 50);
    // The Frame tab shows the frame before it, where the dash took the time.
    expect([bar.tabs[bar.tab]!.name, bar.chosenAt, bar.chosenEvent]).toEqual(["Frame", hitch.at, hitch]);
    const slot = bar.spans.names.indexOf("dash");
    expect(bar.chosenSpans!.ms[slot]).toBeGreaterThan(55);
    expect(shown().some((n) => /the frame before the event 3\d s ago/.test(n.text))).toBe(true);
    // Back on the timeline, the chosen second still has its frames one by one, 1,800 frames back.
    bar.show(0);
    await play(run, 50);
    expect(shown().map((n) => n.text).filter((t) => t.startsWith("the frames of"))).toEqual([expect.stringMatching(/^the frames of 3\d s ago$/)]);
    bar.show(bar.tabs.findIndex((t) => t.name === "Frame"));
    await play(run, 50);
    app.key("F8", true);
    app.key("F8", false);
    for (let i = 0; i < 400 && !bar.saved.startsWith("saved") && !bar.saved.startsWith("not"); i++) {
      run(20);
      await Bun.sleep(2);
    }
    expect(bar.saved).toMatch(/^saved capture 1/);
    const folder = join(dir, "0001"), read = (name: string) => JSON.parse(readFileSync(join(folder, name), "utf8"));
    const report = read("report.json"), perf = read("perf.json"), events = read("events.json"), net = read("net.json");
    // When: the capture began when the bar did, not three minutes back, and the chosen moment is the hitch's.
    const start = perf.start as number;
    expect(start).toBe(Math.round(bar.recordingFrom));
    expect(app.nowMs - start - report.ms).toBeGreaterThanOrEqual(0);
    expect(app.nowMs - start - report.ms).toBeLessThan(2000);
    expect(report.chosen.at).toBe(Math.round(hitch.at - start));
    const saved = events.events.find((e: { kind: string }) => e.kind === "long frame");
    expect([saved.at, saved.cause]).toEqual([report.chosen.at, hitch.cause]);
    expect(events.events.filter((e: { kind: string }) => e.kind === "long task").map((e: { size: number }) => e.size)).toEqual([90]);
    expect(report.chosen.what).toContain("long frame");
    expect(report.chosen.what).toContain("dash");
    // Where: the chosen picture was taken where the hitch was, not where the save was.
    const picture = report.shots[report.chosen.shot];
    expect(Math.abs(picture.at - report.chosen.at)).toBeLessThan(1000);
    expect(Math.hypot(picture.place[0] - there[0]!, picture.place[2] - there[2]!)).toBeLessThan(2);
    expect(Math.hypot(report.place.x - there[0]!, report.place.z - there[2]!)).toBeGreaterThan(100);
    const md = readFileSync(join(folder, "report.md"), "utf8");
    expect(md).toContain("## Chosen in the bar");
    expect(md).toContain(`tp ${picture.place[0].toFixed(2)}`);
    // What: the dash, in the event, in the slowest frame the record kept, and nowhere the card's passes.
    expect(saved.top[0].slot).toMatch(/\bdash$/);
    const names = perf.spans.names as string[], slowest = perf.spans.slowest[0];
    expect(slowest.ms[names.indexOf("dash")]).toBeGreaterThan(55);
    expect(Math.abs(slowest.at - report.chosen.at)).toBeLessThan(100);
    // Each record says what part of the capture it holds; the frame ring and the span ring both hold all 36 s of this one.
    expect(perf.window).toEqual({ from: expect.any(Number), to: report.ms });
    expect(perf.window.from).toBeLessThan(100);
    expect(perf.spans.from).toBeLessThan(100);
    expect(events.window).toEqual({ from: 0, to: report.ms });
    // The socket's whole seconds lie inside the capture, and its rates are over them.
    expect(net.window.to - net.window.from).toBe(net.seconds * 1000);
    expect(net.window.from).toBeGreaterThanOrEqual(0);
    expect(net.window.to).toBeLessThanOrEqual(report.ms);
    expect(net.seconds).toBeGreaterThanOrEqual(Math.floor(report.ms / 1000) - 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
