import { expect, test } from "bun:test";
import { previewTake, type PreviewTake } from "../../client/core/debug/audio-preview.ts";
import type { DebugBar } from "../../client/core/debug/debug.ts";
import { Draw, KEY_DEBUG } from "../../client/core/debug/draw.ts";
import { AudioTab } from "../../client/core/debug/tab-audio.ts";
import type { SoundEvent, Sounds } from "../../client/core/sound/sounds.ts";
import { cleanPerf } from "../../shared/report.ts";

const id = "core:dodo/sound/call";
const event: SoundEvent = { id, at: 1010, owner: "core:dodo", cue: "call", kind: "vocal", bus: 0, serial: 7, loop: false,
  take: 1, hash: "ab", rate: 1.1, gain: 0.25, delay: 0.1, distance: 15, status: "started" };

function fixture() {
  const starts: PreviewTake[] = [], lines: string[] = [], copied: string[] = [], requests: string[] = [];
  const finishes: (() => void)[] = [];
  const sounds = {
    observe: null, library: {
      index: new Map([[id, 0]]), first: [10], stats: { failed: 0, dead: 0 },
      sounds: [{ id, at: 100, file: 4, rate: 24000, takes: [
        { bytes: 50, samples: 100, hash: "aa" }, { bytes: 32, samples: 200, hash: "ab", from: "chirps" },
      ] }],
    },
    packet: { volume: 1, buses: [1, 1, 1, 1, 1] }, mixer: { serial: new Uint32Array([7]), playing: 1 },
    playing: () => ({ ...event, at: -1, gain: 0.5, rate: 0 }),
  } as unknown as Sounds;
  let stops = 0;
  const preview = {
    stop() { stops++; },
    play(t: PreviewTake, started: () => void) {
      starts.push(t);
      started();
      return new Promise<void>(resolve => finishes.push(resolve));
    },
  };
  const app = {
    nowMs: 1000, sounds, sound: { running: true }, session: { admin: false }, ui: { settings: { muted: false }, frame: { height: 630 } },
    copyText: (s: string) => copied.push(s),
  };
  const bar = {
    app, unit: 1, holdsPointer: true, port: {
      origin: 0, preview,
      post: async (_: string, fields: [string, string][]) => {
        requests.push(fields[1]![1]);
        return { status: 200, text: JSON.stringify({ sheet: "sound/sounds.json", file: "sound/call.wav", start: 1, end: 3 }) };
      },
    },
    token: () => "secret", line: (_: number, __: number, text: string) => lines.push(text),
    scroll: 0, touch() {}, restartPage() {},
  } as unknown as DebugBar;
  const tab = new AudioTab(bar), draw = new Draw();
  tab.bind(sounds);
  const send = (change: Partial<SoundEvent> = {}) => {
    app.nowMs = change.at ?? event.at;
    sounds.observe?.({ ...event, ...change });
  };
  function layout(width = 800) {
    draw.begin();
    tab.lay(bar, draw, 0, 200, width, 240, app.nowMs);
    const rows = Array.from({ length: draw.count }, (_, i) => draw.boxOf(KEY_DEBUG + i)!);
    for (const row of rows) expect(row.x + row.w).toBeLessThanOrEqual(width);
    return rows;
  }
  function press(word: string) {
    const i = layout().findIndex(row => row.label.includes(word));
    if (i < 0) throw new Error("No button for " + word);
    const [act, arg] = draw.hit(KEY_DEBUG + i)!;
    tab.press(bar, { act, arg, fx: 0, fy: 0 });
  }
  const text = (width?: number) => layout(width).map(r => r.text).join(" ");
  return { app, tab, send, sounds, starts, lines, copied, requests, finishes, stops: () => stops, press, text };
}

test("a frozen list keeps its take while capture continues and clips by time", () => {
  const f = fixture();
  f.send();
  f.press("Freeze");
  f.send({ at: 1020, hash: "aa", take: 0 });
  f.send({ at: 1030, status: "failed", serial: 0, reason: "decode" });
  f.send({ at: 1040, status: "failed", serial: 0 });
  expect(f.text()).toContain("1 listed");
  expect(f.lines).toHaveLength(1);
  const record = f.tab.record(1015, 1035);
  expect(record).toMatchObject({ events: [{ at: 5, take: 1 }, { at: 15, take: 2, reason: "decode" }] });
  f.press("Resume");
  expect(f.text()).toContain("2 listed");
  f.press("Problems");
  expect(f.text()).toContain("failed");
  f.press("Clear");
  expect(f.text()).toContain("0 listed");
  f.tab.bind(null);
  expect(f.sounds.observe).toBeNull();
});

test("the kind filter cycles through the recorded effects", () => {
  const f = fixture();
  f.send();
  f.send({ kind: "step", at: 1030 });
  f.press("All kinds");
  expect(f.text()).toContain("1 listed");
  expect(f.text()).not.toContain("vocal");
  f.press("step ›");
  expect(f.text()).toContain("vocal");
  f.press("vocal ›");
  expect(f.text()).toContain("2 listed");
});

test("playing finds existing voices and displays their current gain", () => {
  const f = fixture();
  f.press("Playing");
  expect(f.text()).toContain("Earlier");
  f.send();
  f.press("vocal");
  expect(f.text()).toContain("gain 0.50");
  f.press("Resume");
  f.sounds.mixer.serial[0] = 0;
  expect(f.text()).toContain("0 listed");
});

test("preview uses the exact range, supports other takes and stops on mute", async () => {
  const f = fixture();
  f.send();
  f.press("Preview");
  expect(f.starts[0]).toMatchObject({ file: 4, at: 150, bytes: 32, hash: "ab", buffer: 11, speed: 1 });
  expect(f.text(282)).toContain("chirps");
  f.press("Pitch");
  expect(f.starts[1]?.speed).toBe(1.1);
  f.finishes[0]!();
  await Promise.resolve();
  expect(f.text()).toContain("Previewing");
  f.press("Take ›");
  f.press("Preview 1×");
  expect(f.starts[2]).toMatchObject({ at: 100, buffer: 10, hash: "aa" });
  f.app.ui.settings.muted = true;
  f.tab.check();
  expect(f.stops()).toBe(3);
  f.press("Preview 1×");
  expect(f.starts).toHaveLength(3);
  expect(f.text()).toContain("Unmute");
  expect(previewTake(f.sounds, { ...event, hash: "old" }, 0, 1)).toBeNull();
  f.tab.leave();
  expect(f.text()).not.toContain("chirps");
});

test("source lookup needs admin and ignores a reply after a new selection", async () => {
  const f = fixture();
  f.send();
  f.press("vocal");
  expect(f.text()).not.toContain("Source");
  f.press("Copy ref");
  expect(f.copied[0]).toBe(id + "#2@ab");
  f.app.session.admin = true;
  f.press("Source");
  f.press("Take ›");
  await Promise.resolve();
  expect(f.text()).not.toContain("call.wav");
  f.press("Source");
  await Promise.resolve();
  expect(f.requests).toEqual([id + "#2@ab", id + "#1@aa"]);
  f.press("Copy ref");
  expect(f.copied[1]).toContain("sound/call.wav · 1–3 s");
  const saved = JSON.stringify(f.tab.record(1000, 1020));
  expect(saved).not.toContain("call.wav");
  expect(saved).not.toContain("secret");
  f.app.session.admin = false;
  expect(f.text()).not.toContain("call.wav");
});

test("history wraps and the capture reader keeps only declared event fields", () => {
  const f = fixture();
  for (let i = 0; i < 1030; i++) f.send({ at: 1000 + i, serial: i + 1 });
  const sound = f.tab.record(1000, 2100);
  if (!sound) throw new Error("missing audio");
  expect(sound.window).toEqual({ from: 6, to: 1100 });
  expect(sound.events).toHaveLength(1024);
  expect(f.text()).toContain("1024 listed");
  Object.assign(sound.events[0]!, { file: "/private/take", token: "secret" });
  const result = cleanPerf(JSON.stringify({ sound }));
  expect(result).toHaveProperty("perf.sound.events.0.hash", "ab");
  expect(JSON.stringify(result)).not.toMatch(/private|secret/);
});
