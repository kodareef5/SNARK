// The talk panel (client/core/ui/talk.ts): its layout at desktop and phone sizes, its keys, and the prompt that offers it.

import { expect, test } from "bun:test";
import { KEY_PROMPT } from "../../client/core/hud/prompt.ts";
import { chatBand, hotbarTop } from "../../client/core/hud/layout.ts";
import type { TalkView } from "../../client/core/talk.ts";
import { textWidth } from "../../client/core/ui/nodes.ts";
import { KEY_TALK_BYE, KEY_TALK_HINT, KEY_TALK_LINE, KEY_TALK_NAME, KEY_TALK_OPTION, KEY_TALK_PANEL } from "../../client/core/ui/talk.ts";
import { camp, count, direct, pilot, pos, screen, shown, tap, until, type Direct } from "../kit/kit.ts";
import type { Scene } from "../../shared/cast/catalogue.ts";
import { SESSION_ALIVE } from "../../shared/net/protocol.ts";
import { HOTBAR_SLOTS } from "../../shared/sim/items.ts";

/** A vendor who stands a long while. */
const VENDOR: Scene = {
  id: "test:vendor", name: "vendor", about: "", place: { tags: ["plaza"] }, tags: ["social"], needs: ["walk", "emote", "speech"], weight: 0, cooldown: 60, most: 900,
  roles: [{ role: "a", archetypes: ["cast:vendor"], count: [1, 1] }], script: { a: [{ do: "wait", s: [600, 600] }, { do: "leave" }] },
};

const TALK: TalkView = {
  serial: 7, speaker: 3, name: "Marisol",
  line: "Fresh off the grill, the best croquetas on the whole of Ocean Drive. What do you want, sweetheart? I have not got all day.",
  options: [
    { label: "Cooked meat, please. (8 berries)", short: false },
    { label: "Jerky for the road. (2 hide)", short: true },
    { label: "Buy my raw meat? (5 meat for 10 berries)", short: false },
    { label: "Just looking.", short: false },
  ],
};

function shownWith(d: Direct, talk: TalkView | null = TALK) {
  Object.assign(d.session, { sessionState: SESSION_ALIVE, talk });
  return d.build();
}

test("the panel sits inside the screen, clear of the crosshair, the hotbar and the chat, its answers sharing one edge", () => {
  // Desktop, a large desktop, a tall phone upright with its notch and home bar, and the phone on its side.
  for (const [w, h, insets] of [[1280, 720, [0, 0, 0, 0]], [1920, 1080, [0, 0, 0, 0]], [390, 844, [0, 47, 0, 34]], [844, 390, [47, 0, 47, 21]]] as const) {
    const d = direct(w, h, insets);
    const f = shownWith(d);
    const at = `${w}x${h}`;
    const panel = f.find(KEY_TALK_PANEL)!;
    expect(panel, at).not.toBeNull();
    expect(panel.x >= f.left && panel.y >= f.top && panel.x + panel.w <= f.width - f.right && panel.y + panel.h <= f.height - f.bottom, at).toBe(true);
    expect(panel.y + panel.h, at).toBeLessThanOrEqual(hotbarTop(f, HOTBAR_SLOTS));
    // The person stands under the crosshair: the panel keeps 20 units off it every way.
    const cx = f.width / 2, cy = f.height / 2;
    expect(cx + 20 < panel.x || cx - 20 > panel.x + panel.w || cy + 20 < panel.y || cy - 20 > panel.y + panel.h, at).toBe(true);
    // The chat's log stands bottom left, from its band's top down.
    expect(panel.x >= f.left + 12 + Math.max(180, Math.min(285, f.width * 0.22)) || panel.y + panel.h <= chatBand(f, d.hud).top, at).toBe(true);
    expect(f.find(KEY_TALK_NAME)!.text).toBe("Marisol");
    // A long line wraps to three rows at most, each within the panel.
    const rows = [0, 1, 2, 3].map((i) => f.find(KEY_TALK_LINE + i)).filter((n) => n !== null);
    expect(rows.length, at).toBeGreaterThan(0);
    expect(rows.length, at).toBeLessThanOrEqual(3);
    for (const r of rows) expect(textWidth(r!.text, r!.style), at).toBeLessThanOrEqual(r!.w);
    const buttons = [0, 1, 2, 3].map((i) => f.find(KEY_TALK_OPTION + i)!);
    expect(new Set(buttons.map((b) => `${b.x},${b.w}`)).size, at).toBe(1);
    for (const [i, b] of buttons.entries()) {
      expect(b.text.startsWith(`${i + 1}  `), at).toBe(true);
      expect(b.y + b.h, at).toBeLessThanOrEqual(panel.y + panel.h);
      if (i > 0) expect(b.y, at).toBeGreaterThan(buttons[i - 1]!.y + buttons[i - 1]!.h);
    }
    // What cannot be paid for is dimmed.
    expect(buttons.map((b) => b.alpha), at).toEqual([1, 0.5, 1, 1]);
    expect(f.find(KEY_TALK_HINT)!.text).toBe("1-4 answer   E or Esc goodbye");
  }
});

test("with a pad the d-pad names the answers; by touch they are buttons and goodbye is one", () => {
  const pad = direct(1280, 720);
  pad.ui.inputDevice = 1;
  let f = shownWith(pad);
  expect([0, 1, 2, 3].map((i) => f.find(KEY_TALK_OPTION + i)!.text.split("  ")[0])).toEqual(["Up", "Right", "Down", "Left"]);
  expect(f.find(KEY_TALK_HINT)!.text).toBe("D-pad answers   Y goodbye");
  const finger = direct(390, 844, [0, 47, 0, 34], { finger: true });
  f = shownWith(finger);
  expect(f.find(KEY_TALK_OPTION)!.text).toBe("Cooked meat, please. (8 berries)");
  const bye = f.find(KEY_TALK_BYE)!;
  expect([bye.text, bye.interactive, f.find(KEY_TALK_HINT)]).toEqual(["Goodbye", true, null]);
  // With no talk open nothing of it is drawn.
  f = shownWith(direct(1280, 720), null);
  expect(f.find(KEY_TALK_PANEL)).toBeNull();
});

test("keys 1 to 4 answer and Escape says goodbye while a talk is open, and leave the hotbar alone otherwise", () => {
  const d = direct(1280, 720);
  const sent: { op: number; bytes: number[] }[] = [];
  d.session.command = (op, args) => {
    const bytes: number[] = [];
    args?.({ varint: (v: number) => bytes.push(v), u8: (v: number) => bytes.push(v) } as never);
    sent.push({ op, bytes });
    return sent.length;
  };
  shownWith(d);
  const press = (code: string) => d.ui.key(code, true, false, d.session) && (d.ui.key(code, false, false, d.session), true);
  expect(press("Digit3")).toBe(true);
  expect(press("Escape")).toBe(true);
  expect(sent.map((s) => s.bytes)).toEqual([[7, 2], [7, 255]]);
  // Three answers: the fourth digit is the hotbar's again.
  Object.assign(d.session, { talk: { ...TALK, options: TALK.options.slice(0, 3) } });
  const before = sent.length;
  d.ui.key("Digit4", true, false, d.session);
  expect(sent.length).toBe(before);
  Object.assign(d.session, { talk: null });
  d.ui.key("Digit1", true, false, d.session);
  expect(sent.length).toBe(before);
});

test("in the game: the prompt offers talk, E opens the panel, a digit buys, and Escape closes it", () => {
  const { h, ada } = camp({ screen: true, items: { "core:berry": 10 }, host: { cast: { activity: 0, hostility: 0 } } });
  const host = h.host.cast;
  host.cast.library([...host.situations, VENDOR]);
  const view = screen(h, ada);
  const me = pos(h, ada), yaw = pilot(h, ada).yaw;
  const s = host.cast.play("test:vendor", { x: me.x + Math.sin(yaw) * 2, z: me.z + Math.cos(yaw) * 2 }, { now: true })!;
  expect(until(h, () => s.parts[0]!.pid !== undefined && h.host.records.entOf.has(s.parts[0]!.pid), 5)).toBe(true);
  const e = h.host.records.entOf.get(s.parts[0]!.pid!)!;
  const name = h.host.records.byPid.get(h.world.ents.pid[e]!)!.name;
  const at = pos(h, e);
  const p = pilot(h, ada);
  p.yaw = Math.atan2(at.x - me.x, at.z - me.z);
  p.pitch = -0.1;
  expect(until(h, () => shown(view, KEY_PROMPT) === `E talk  ${name}`, 5)).toBe(true);
  tap(h, view, "KeyE");
  expect(until(h, () => shown(view, KEY_TALK_NAME) === name, 3)).toBe(true);
  expect(shown(view, KEY_TALK_OPTION)).toBe("1  Cooked meat, please. (8 berries)");
  expect(shown(view, KEY_PROMPT)).toBe(`E goodbye  ${name}`);
  const held = ada.held;
  tap(h, view, "Digit1");
  expect(until(h, () => count(h, ada, "core:meat_cooked") === 2, 3)).toBe(true);
  // The hotbar kept its slot: the digit was the panel's.
  expect(ada.held).toBe(held);
  tap(h, view, "Escape");
  expect(until(h, () => shown(view, KEY_TALK_PANEL) === null && ada.talk === null, 3)).toBe(true);
});
