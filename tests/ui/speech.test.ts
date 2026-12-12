// Lines said aloud over the heads that said them: which bodies get one, for how long, and how a bubble is laid out.

import { expect, test } from "bun:test";
import { HudModel, MAX_BUBBLES, OverheadModel, SPEECH_RANGE, fillOverhead, fillSpeech, type Heads } from "../../client/core/hud.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { RemoteSample, type ClientSession } from "../../client/core/session.ts";
import { SPEECH_BASE, SPEECH_MOST, hear, speechSeconds, spokenWords, type Speech } from "../../client/core/speech.ts";
import { KEY_CROSS } from "../../client/core/ui/hud.ts";
import { K_PANEL, K_TEXT, textWidth } from "../../client/core/ui/nodes.ts";
import { KEY_OVER_PANEL, KEY_SPEECH, SPEECH_ROWS } from "../../client/core/ui/tame.ts";
import { Ui } from "../../client/core/ui/ui.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { makeHandle } from "../../shared/ids.ts";
import { flatWorld } from "../fixtures/world.ts";
import "../../client/core/led-late.ts";
import { dronesOf } from "../../client/core/ee-drones.ts";
import { handleIndex } from "../../shared/ids.ts";
import { camp, screen, tap } from "../kit/kit.ts";

const NO_HEADS: Heads = { overhead: () => false };
const isSpeech = (key: number): boolean => key >= KEY_SPEECH && key < KEY_SPEECH + MAX_BUBBLES * (SPEECH_ROWS + 1);

/** A viewer at (50, 0, 40) looking north, its own body id 1 at its feet, and people of ids 2 on standing at `places`. */
function street(places: [number, number][]) {
  const w = flatWorld(2);
  const reg = w.reg;
  const kind = reg.index.get("core:civilian") ?? reg.index.get("core:dodo")!;
  const r = new RemoteSample();
  r.count = places.length + 1;
  [r.id[0], r.gen[0], r.kind[0], r.x[0], r.y[0], r.z[0]] = [1, 0, kind, 50, 0, 40];
  places.forEach(([x, z], k) => {
    const i = k + 1;
    [r.id[i], r.gen[i], r.kind[i], r.x[i], r.y[i], r.z[i], r.level[i]] = [i + 1, 3, kind, x, 0, z, 1];
  });
  const speech = new Map<number, Speech>();
  const session = { world: w, registry: reg, ownHandle: makeHandle(1, 0), own: { x: 50, y: 0, z: 40 }, driving: -1, tribe: { team: 0 }, looked: null, speech, tickClock: 0 } as unknown as ClientSession;
  const cam = new Camera();
  [cam.x, cam.y, cam.z, cam.yaw, cam.pitch, cam.aspect] = [50, 1.62, 40, 0, -0.1, 16 / 9];
  cam.update();
  return { w, r, session, cam, speech, say: (id: number, text: string, gen = 3) => hear(speech, makeHandle(id, gen), text, session.tickClock) };
}

test("a line's words lose the name before them and last longer the more they are", () => {
  expect(spokenWords("[Admin] ada: hi: there")).toBe("hi: there");
  expect(spokenWords("no colon here")).toBe("no colon here");
  expect(speechSeconds("hi")).toBeGreaterThan(SPEECH_BASE);
  expect(speechSeconds("one two three four")).toBeGreaterThan(speechSeconds("one two"));
  expect(speechSeconds("word ".repeat(60))).toBe(SPEECH_MOST);
});

test("a body's new line replaces its old one, so each body shows one bubble", () => {
  const { r, session, cam, speech, say } = street([[50, 46]]);
  say(2, "Scout: first");
  say(2, "Scout: second");
  expect(speech.size).toBe(1);
  const m = new OverheadModel();
  fillSpeech(m, session, r, cam, NO_HEADS, true);
  expect([m.bubbleCount, m.bubbles[0]!.text, m.bubbles[0]!.alpha]).toEqual([1, "second", 1]);
});

test("a bubble fades out at the end of its time and is then let go", () => {
  const { r, session, cam, speech, say } = street([[50, 46]]);
  say(2, "Scout: anyone about?");
  const seconds = speech.get(2)!.seconds;
  const m = new OverheadModel();
  (session as { tickClock: number }).tickClock = (seconds - 0.3) * TICK_RATE;
  fillSpeech(m, session, r, cam, NO_HEADS, true);
  expect(m.bubbleCount).toBe(1);
  expect(m.bubbles[0]!.alpha).toBeGreaterThan(0.3);
  expect(m.bubbles[0]!.alpha).toBeLessThan(0.7);
  (session as { tickClock: number }).tickClock = (seconds + 0.1) * TICK_RATE;
  fillSpeech(m, session, r, cam, NO_HEADS, true);
  expect([m.bubbleCount, speech.size]).toEqual([0, 0]);
});

test("no bubble past the range, behind a wall, off screen, or over a newer body in that slot", () => {
  const { w, r, session, cam, say } = street([[50, 46], [50, 40 + SPEECH_RANGE + 5], [50, 30], [56, 52], [44, 50]]);
  for (let id = 2; id <= 6; id++) say(id, `p${id}: hello`);
  say(6, "p6: stale", 2);
  const m = new OverheadModel();
  fillSpeech(m, session, r, cam, NO_HEADS, true);
  // Only the one 6 m ahead and the one off to the side; 35 m off is too far, and 10 m behind is off screen.
  expect(m.bubbles.slice(0, m.bubbleCount).map((b) => b.text)).toEqual(["hello", "hello"]);
  w.structs.add(w.kind("core:wall"), 50, 1.5, 44, 0, 0, 1);
  fillSpeech(m, session, r, cam, NO_HEADS, true);
  expect(m.bubbleCount).toBe(1);
  expect(m.bubbles[0]!.far).toBeGreaterThan(10);
});

test("the viewer's own line shows over their body only where the camera stands off it", () => {
  const { r, session, cam, say } = street([]);
  say(1, "ada: over here", 0);
  [cam.z, cam.y, cam.pitch] = [35, 2.5, -0.15];
  cam.update();
  const m = new OverheadModel();
  fillSpeech(m, session, r, cam, NO_HEADS, false);
  expect(m.bubbleCount).toBe(0);
  fillSpeech(m, session, r, cam, NO_HEADS, true);
  expect([m.bubbleCount, m.bubbles[0]?.text]).toEqual([1, "over here"]);
});

test("a crowd all talking shows the nearest MAX_BUBBLES bubbles, nearest first", () => {
  const { r, session, cam, say } = street(Array.from({ length: 20 }, (_, k): [number, number] => [44 + (k % 5) * 3, 46 + Math.floor(k / 5) * 4]));
  for (let id = 2; id <= 21; id++) say(id, `p${id}: hi`);
  const m = new OverheadModel();
  fillSpeech(m, session, r, cam, NO_HEADS, true);
  expect(m.bubbleCount).toBe(MAX_BUBBLES);
  for (let k = 1; k < m.bubbleCount; k++) expect(m.bubbles[k]!.far).toBeGreaterThanOrEqual(m.bubbles[k - 1]!.far);
});

test("a long line shows in two rows ending in an ellipsis, on the canvas, clear of the crosshair", () => {
  const long = "I have walked these streets since before the water came and I will tell you all of it if you sit a while";
  for (const aspect of [4 / 3, 16 / 9, 21 / 9, 9 / 16]) {
    for (const u of [-0.2, 0, 0.5, 0.9, 1.2]) {
      for (const v of [-0.1, 0.05, 0.5, 0.8, 1.1]) {
        const ui = new Ui();
        const hud = new HudModel();
        hud.overhead.bubbles[0] = { u, v, far: 5, text: long, alpha: 1, looked: false };
        hud.overhead.bubbleCount = 1;
        ui.build(aspect, hud, null);
        const f = ui.frame;
        const where = `${aspect} at ${u}, ${v}`;
        const nodes = f.nodes.slice(0, f.count).filter((n) => isSpeech(n.key));
        const rows = nodes.filter((n) => n.kind === K_TEXT);
        const panel = nodes.find((n) => n.kind === K_PANEL)!;
        expect(rows.length, where).toBe(SPEECH_ROWS);
        expect(rows[SPEECH_ROWS - 1]!.text.endsWith("…"), where).toBe(true);
        for (const n of nodes) expect(n.x >= -0.01 && n.y >= -0.01 && n.x + n.w <= f.width + 0.01 && n.y + n.h <= f.height + 0.01, `${where} key ${n.key}`).toBe(true);
        for (const n of rows) {
          expect(textWidth(n.text, n.style), where).toBeLessThanOrEqual(n.w + 0.01);
          expect(n.x >= panel.x && n.x + n.w <= panel.x + panel.w && n.y >= panel.y && n.y + n.h <= panel.y + panel.h + 0.01, where).toBe(true);
        }
        const cross = f.find(KEY_CROSS);
        if (cross) expect(panel.y + panel.h <= cross.y || panel.x + panel.w <= cross.x || panel.x >= cross.x + cross.w, where).toBe(true);
      }
    }
  }
});

test("the looked-at speaker's bubble stands on the mark over it, and fades with its node", () => {
  const { r, session, cam, say } = street([[50, 44]]);
  say(2, "Scout: anyone about?");
  const ui = new Ui();
  const hud = new HudModel();
  fillOverhead(hud.overhead, session, r, cam, NO_HEADS, 1.62, 0, Math.atan2(1 - 1.62, 4));
  fillSpeech(hud.overhead, session, r, cam, NO_HEADS, false);
  expect([hud.overhead.look, hud.overhead.bubbles[0]?.looked]).toEqual([true, true]);
  hud.overhead.bubbles[0]!.alpha = 0.4;
  ui.build(16 / 9, hud, null);
  const f = ui.frame;
  const mark = f.find(KEY_OVER_PANEL)!;
  const bubble = f.find(KEY_SPEECH)!;
  expect(bubble.y + bubble.h).toBeLessThanOrEqual(mark.y + 0.01);
  expect(f.nodes.indexOf(bubble)).toBeLessThan(f.nodes.indexOf(mark));
  expect([bubble.alpha, f.find(KEY_SPEECH + 1)!.alpha, f.find(KEY_SPEECH + 1)!.text]).toEqual([0.4, 0.4, "anyone about?"]);
});

test("a companion's line stands over his drone, beside the survivor's head and not on it, and from the eye too", () => {
  const { h, ada } = camp({ screen: true, cheats: false });
  try {
    const view = screen(h, ada), app = view.app, o = app.hud.overhead, own = handleIndex(ada.ownHandle);
    const at = [0, 0, 0], on = [0, 0, 0], head = [0, 0, 0];
    /** Where the one bubble is from where the drone is on the screen, and from the survivor's head, in shares of the view. */
    const off = (): number[] => {
      expect([dronesOf(ada).place(own, at), o.bubbleCount]).toEqual([true, 1]);
      // The line is a pod's height over his middle.
      app.cam.project(at[0]!, at[1]! + 0.24, at[2]!, on);
      const body = app.scene!.own!;
      app.cam.project(body.x, body.y + h.reg.bodyHeight[body.kind]!, body.z, head);
      return [Math.hypot(o.bubbles[0]!.u - on[0]!, o.bubbles[0]!.v - on[1]!), Math.hypot(o.bubbles[0]!.u - head[0]!, o.bubbles[0]!.v - head[1]!)];
    };
    const called = h.say(ada, "ee call")[0]!.slice(9);
    h.run(1500);
    // From behind the body: the line is at the drone, which is off to the side of the head.
    expect(app.scene!.own!.firstPerson).toBe(false);
    const [near, far] = off();
    expect(o.bubbles[0]!.text).toBe(called);
    expect(near).toBeLessThan(0.02);
    expect(far).toBeGreaterThan(0.05);
    // Its own survivor said nothing: no line is kept for the body itself.
    expect(ada.speech.has(own)).toBe(false);
    // From the eye the body's own line would not show; his does, where he keeps before the eye.
    tap(h, view, "KeyV");
    h.say(ada, "ee dismiss");
    h.run(900);
    expect(app.scene!.own!.firstPerson).toBe(true);
    expect(off()[0]).toBeLessThan(0.02);
    expect([o.bubbles[0]!.u > 0.5, o.bubbles[0]!.u < 1]).toEqual([true, true]);
  } finally {
    h.host.shutdown();
  }
});
