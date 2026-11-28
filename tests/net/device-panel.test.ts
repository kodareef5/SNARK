// OWN_PANEL on the wire: a device's panel reaches its survivor on open and on each change, 1 KB at most, and shuts when
// the survivor walks off, dies, shuts it or the module does.
import { expect, test } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import { takePanel } from "../../client/core/device-panel-load.ts";
import { BitReader } from "../../shared/net/codec.ts";
import { DEVICE_CLOSE, PANEL_BYTES, ROW_TEXT, readPanel, type WirePanel } from "../../shared/net/panel.ts";
import { CMD_STRUCT, RESULT_OK } from "../../shared/net/protocol.ts";
import { NO_PIN, STRUCT_USE } from "../../shared/world/upkeep.ts";
import type { Harness } from "../fixtures/net.ts";
import { deviceCamp, setDown, useDevice } from "../fixtures/device-kinds.ts";
import { put, send } from "../kit/kit.ts";

/** What the session was last sent: a panel, null for shut, undefined for nothing new. Its bytes go in `sizes`. */
function sent(s: ClientSession, sizes: number[] = []): WirePanel | null | undefined {
  const bytes = takePanel(s);
  if (bytes === undefined) return undefined;
  sizes.push(bytes.length);
  return bytes.length === 0 ? null : readPanel(new BitReader(bytes));
}

function opened(h: Harness, s: ClientSession, ref: number): void {
  expect(send(h, s, CMD_STRUCT, (w) => (w.u32(ref), w.u8(STRUCT_USE), w.u16(NO_PIN)))).toBe(RESULT_OK);
  h.run(200);
}

test("a panel comes on open and again on each change, under 1 KB", () => {
  const { h, ada } = deviceCamp();
  const box = setDown(h, ada, "test:piece_switch_box", 0, 2.5);
  h.run(100);
  sent(ada);
  const sizes: number[] = [];
  opened(h, ada, box);
  const first = sent(ada, sizes)!;
  expect([first.device, first.ref, first.title, first.rows.length]).toEqual([h.host.fixtures.find(box)!.pid, box, "Switch box", 3]);
  expect(first.rows[0]).toEqual({ type: ROW_TEXT, text: "Pressed 0 times" });
  // Nothing changed, nothing sent.
  h.run(200);
  expect(sent(ada)).toBeUndefined();
  expect(useDevice(h, ada, box, 1)).toBe(RESULT_OK);
  h.run(200);
  expect(sent(ada, sizes)!.rows[0]).toEqual({ type: ROW_TEXT, text: "Pressed 1 times" });
  expect(sizes.every((n) => n > 0 && n <= PANEL_BYTES)).toBe(true);
});

test("a panel shuts when its survivor walks out of reach, dies, or shuts it", () => {
  const { h, ada, at } = deviceCamp();
  const box = setDown(h, ada, "test:piece_switch_box", 0, 2.5);
  const pid = h.client(ada)!.pid;
  h.run(100);
  sent(ada);
  opened(h, ada, box);
  expect(sent(ada)).not.toBeNull();
  put(h, ada, { x: at.x + 12, z: at.z });
  h.run(200);
  expect([sent(ada), h.host.devices.openFor(pid)]).toEqual([null, 0]);

  put(h, ada, at);
  opened(h, ada, box);
  expect(sent(ada)).not.toBeNull();
  h.say(ada, "suicide");
  h.run(300);
  expect([sent(ada), h.host.devices.openFor(pid)]).toEqual([null, 0]);
});

test("a panel the survivor shuts is not sent again; one the module shuts is told shut", () => {
  const { h, ada, heard } = deviceCamp();
  const box = setDown(h, ada, "test:piece_switch_box", 0, 2.5);
  const pid = h.client(ada)!.pid;
  h.run(100);
  sent(ada);
  opened(h, ada, box);
  expect(sent(ada)).not.toBeNull();
  expect(useDevice(h, ada, box, DEVICE_CLOSE)).toBe(RESULT_OK);
  expect(h.host.devices.openFor(pid)).toBe(0);
  // Shut by its survivor, it is told shut once, and a press after it sends no panel.
  h.run(200);
  expect(sent(ada)).toBeNull();
  expect(useDevice(h, ada, box, 1)).toBe(RESULT_OK);
  h.run(200);
  expect(sent(ada)).toBeUndefined();

  opened(h, ada, box);
  expect(sent(ada)).not.toBeNull();
  const id = h.host.fixtures.find(box)!.pid;
  heard.m!.panel(pid, id, null);
  h.run(200);
  expect([sent(ada), h.host.devices.openFor(pid)]).toEqual([null, 0]);
});

test("a panel over 1 KB is refused; one just under goes whole", () => {
  const { h, ada, heard } = deviceCamp();
  const box = setDown(h, ada, "test:piece_switch_box", 0, 2.5);
  const pid = h.client(ada)!.pid, id = h.host.fixtures.find(box)!.pid;
  h.run(100);
  sent(ada);
  const items = (n: number) => Array.from({ length: n }, (_, i) => ({ arg: i, text: `Pad ${String(i).padStart(2, "0")} ${"x".repeat(20)}` }));
  const rows = (n: number) => [{ type: "list" as const, action: "press", label: "Pads", items: items(28) }, { type: "list" as const, action: "press", label: "More", items: items(n) }];
  expect(() => heard.m!.panel(pid, id, { title: "Pads", rows: rows(8) })).toThrow("over 1024");
  heard.m!.panel(pid, id, { title: "Pads", rows: rows(4) });
  h.run(200);
  const sizes: number[] = [];
  const p = sent(ada, sizes)!;
  expect(p.rows.length).toBe(2);
  expect(sizes[0]!).toBeLessThanOrEqual(PANEL_BYTES);
});
