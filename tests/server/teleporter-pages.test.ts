// A pad's list of places to go is paged to fit the wire: with 25, 60 and 200 public pads of 24-byte names every panel is
// under 1,024 bytes, every pad is on a page, and the last one can be gone to.

import { expect, test } from "bun:test";
import { takePanel } from "../../client/core/device-panel-load.ts";
import { BitReader } from "../../shared/net/codec.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { PANEL_BYTES, ROW_BUTTON, ROW_LIST, readPanel, type WirePanel } from "../../shared/net/panel.ts";
import { setDown, useDevice } from "../fixtures/device-kinds.ts";
import { ACT_GO, ACT_OPEN, PIECE, onPad, padCamp, stand } from "../fixtures/teleport.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { put, survivor } from "../kit/kit.ts";
import type { Harness } from "../fixtures/net.ts";
import type { ClientSession } from "../../client/core/session.ts";

const ACT_PAGE = 5;
const name = (i: number): string => `Outpost ${String(i).padStart(3, "0")}`.padEnd(24, ".");

/** The panel sent last, its bytes checked against the cap. */
function sent(h: Harness, s: ClientSession): WirePanel {
  h.run(150);
  const bytes = takePanel(s)!;
  expect(bytes.length).toBeLessThanOrEqual(PANEL_BYTES);
  return readPanel(new BitReader(bytes))!;
}

const items = (p: WirePanel) => {
  const row = p.rows.find((r) => r.type === ROW_LIST);
  return row?.type === ROW_LIST ? row.items : [];
};
const next = (p: WirePanel) => p.rows.find((r) => r.type === ROW_BUTTON && r.label === "Next");

/** Every page of the pad's list, from the first: each item's name and the place it sends. */
function pages(h: Harness, s: ClientSession, home: number): { text: string; arg: number }[][] {
  useDevice(h, s, home, ACT_OPEN);
  let p = sent(h, s);
  for (let back = 0; back < 50 && p.rows.some((r) => r.type === ROW_BUTTON && r.label === "Previous" && !r.off); back++) {
    useDevice(h, s, home, ACT_PAGE, -1);
    p = sent(h, s);
  }
  const out = [items(p).map((it) => ({ text: it.text, arg: it.arg }))];
  for (let n = 0; n < 50; n++) {
    const b = next(p);
    if (!b || (b.type === ROW_BUTTON && b.off)) break;
    useDevice(h, s, home, ACT_PAGE, 1);
    p = sent(h, s);
    out.push(items(p).map((it) => ({ text: it.text, arg: it.arg })));
  }
  return out;
}

test("25, 60 and 200 pads are each on a page of a panel under 1,024 bytes", () => {
  const { h, ada } = padCamp({ tribe: "Reds", rules: { MaxTeleportersPerTribe: 0, EnemyFoundationPreventionRange: 0 }, place: { map: writeMap(flatMap(8)), at: () => ({ x: 30, z: 16 }) } });
  const spot = (i: number) => ({ x: 30 + (i % 15) * 30, z: 30 + Math.floor(i / 15) * 30 });
  put(h, ada, { x: spot(0).x, z: spot(0).z - 14 });
  const home = setDown(h, ada, PIECE, 0, 14);
  // Another tribe's public pads, as a busy server has.
  const bob = survivor(h, "bob", { tribe: "Blues" });
  const refs = new Map<string, number>();
  let made = 0;
  for (const want of [25, 60, 200]) {
    for (; made < want; made++) {
      const at1 = spot(made + 1);
      put(h, bob, { x: at1.x, z: at1.z - 14 });
      h.say(bob, `give ${PIECE} 1`);
      const ref = setDown(h, bob, PIECE, 0, 14);
      h.host.devices.rename(ref, name(made));
      const d = h.host.devices.at(ref)!;
      d.bag.public = true;
      d.touch();
      refs.set(name(made), ref);
    }
    stand(h, ada, home, 0, -8);
    const all = pages(h, ada, home);
    const names = all.flat().map((it) => it.text);
    expect(names.length, String(want)).toBe(want);
    expect(new Set(names), String(want)).toEqual(new Set(Array.from({ length: want }, (_, i) => name(i))));
    expect(all.length, String(want)).toBeGreaterThan(1);
    // The page is kept: open again and it is the last one still.
    useDevice(h, ada, home, ACT_OPEN);
    expect(items(sent(h, ada)).map((it) => it.text)).toEqual(all.at(-1)!.map((it) => it.text));
  }
  // The last pad of the last page can be gone to.
  const last = pages(h, ada, home).at(-1)!.at(-1)!;
  expect(useDevice(h, ada, home, ACT_GO, last.arg)).toBe(RESULT_OK);
  h.run(5000);
  const ents = h.world.ents, e = h.ent(ada), to = onPad(h, refs.get(last.text)!);
  expect(h.host.teleports.moved).toBe(1);
  expect(Math.hypot(ents.x[e]! - to.x, ents.z[e]! - to.z)).toBeLessThan(12);
});
