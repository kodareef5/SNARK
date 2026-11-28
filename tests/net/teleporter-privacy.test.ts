// Who learns where a teleport goes. A watcher at one pad is told that end alone; those going and the starter's tribe are
// told both ends and the name. Every byte each session is sent is read back, and none is left over.

import { expect, test } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import { takeTeleportBytes } from "../../client/core/teleport-load.ts";
import { BitReader } from "../../shared/net/codec.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { TP_BEGIN, TP_END_FROM, TP_END_TO, TP_GO, TP_LOCK, readTeleport, teleportMessage, type TeleportMessage } from "../../shared/net/teleport.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { useDevice } from "../fixtures/device-kinds.ts";
import { ACT_PUBLIC, goTo, name, onPad, pad, padCamp, stand } from "../fixtures/teleport.ts";
import { put, record, survivor } from "../kit/kit.ts";

const BOTH = TP_END_FROM | TP_END_TO;

/** Every message `s` was sent since last asked, each read to its last byte. */
function heard(s: ClientSession): TeleportMessage[] {
  return takeTeleportBytes(s).map((bytes) => {
    const r = new BitReader(bytes), m = teleportMessage();
    expect(readTeleport(r, m)).toBe(true);
    expect(Math.ceil(r.pos / 8)).toBe(bytes.length);
    return m;
  });
}

/** Two pads 1,100 m apart, Home and Far, on a field wide enough that a watcher may be near one alone. */
function farPads(rules: Record<string, string | number | boolean> = {}) {
  const c = padCamp({ tribe: "Reds", rules, place: { map: writeMap(flatMap(24)), at: () => ({ x: 200, z: 300 }) } });
  const { h, ada, at } = c;
  const a = pad(h, ada, at);
  const b = pad(h, ada, { x: at.x + 1100, z: at.z });
  name(h, ada, b, "Far");
  put(h, ada, { x: at.x, z: at.z - 14 });
  name(h, ada, a, "Home");
  return { ...c, a, b, A: onPad(h, a), B: onPad(h, b) };
}

/** What one session knows of the teleport `id`: the ends and name its begins told, and whether it heard the lock and go. */
function known(told: TeleportMessage[], id: number) {
  const begins = told.filter((m) => m.op === TP_BEGIN && m.id === id);
  const ends = begins.reduce((e, m) => e | m.ends, 0);
  return {
    ends,
    names: [...new Set(begins.map((m) => m.name))],
    from: begins.find((m) => m.ends & TP_END_FROM)?.from ?? null,
    to: begins.find((m) => m.ends & TP_END_TO)?.to ?? null,
    zeros: begins.every((m) => ((m.ends & TP_END_FROM) || (m.from.x === 0 && m.from.z === 0)) && ((m.ends & TP_END_TO) || (m.to.x === 0 && m.to.z === 0))),
    lock: told.some((m) => m.op === TP_LOCK && m.id === id),
    go: told.some((m) => m.op === TP_GO && m.id === id),
  };
}

test("a watcher at either pad learns only that end; those going and the tribe learn both", () => {
  const { h, ada, at, a, A, B } = farPads();
  const eve = survivor(h, "eve", { at: { x: at.x, z: at.z - 14 }, tribe: "Reds" });
  put(h, eve, { x: at.x - 30, z: at.z - 20 });
  const near = survivor(h, "bob", { at: { x: at.x + 30, z: at.z - 20 } });
  const there = survivor(h, "cara", { at: { x: at.x + 1130, z: at.z - 20 } });
  const both = survivor(h, "dan", { at: { x: at.x + 550, z: at.z } });
  stand(h, ada, a);
  for (const s of [ada, eve, near, there, both]) heard(s);
  expect(goTo(h, ada, a, "Far")).toBe(RESULT_OK);
  h.run(5000);
  expect(h.host.teleports.moved).toBe(1);
  const id = h.host.teleports.last.id;
  const of = (s: ClientSession) => known(heard(s), id);
  const [k, e, n, t, d] = [ada, eve, near, there, both].map(of);
  // The departure watcher: its pad, the charge, the lock and the go; nothing of the far pad.
  expect([n!.ends, n!.names, n!.to, n!.zeros, n!.lock, n!.go]).toEqual([TP_END_FROM, [""], null, true, true, true]);
  expect([n!.from!.x, n!.from!.z]).toEqual([Math.fround(A.x), Math.fround(A.z)]);
  // The arrival watcher: the far pad and the arrival; nothing of where it came from.
  expect([t!.ends, t!.names, t!.from, t!.zeros, t!.go]).toEqual([TP_END_TO, [""], null, true, true]);
  expect([t!.to!.x, t!.to!.z]).toEqual([Math.fround(B.x), Math.fround(B.z)]);
  // Within reach of both: both ends, but no name.
  expect([d!.ends, d!.names]).toEqual([BOTH, [""]]);
  // The starter and her tribe: both ends and the name.
  for (const s of [k!, e!]) expect([s.ends, s.names.at(-1), s.to!.x]).toEqual([BOTH, "Far", Math.fround(B.x)]);
});

test("a stranger who goes from a public pad is told the far end at the lock", () => {
  const { h, ada, at, a } = farPads({ TeleportOthersOnPublicPads: true });
  const bob = survivor(h, "bob", { at: { x: at.x + 30, z: at.z - 20 } });
  stand(h, ada, a, 0, -6);
  expect(useDevice(h, ada, a, ACT_PUBLIC, 1)).toBe(RESULT_OK);
  stand(h, bob, a, 4, 2);
  heard(bob);
  expect(goTo(h, ada, a, "Far")).toBe(RESULT_OK);
  h.run(1000);
  const id = h.host.teleports.travelling(record(h, ada).pid);
  expect(known(heard(bob), id)).toMatchObject({ ends: TP_END_FROM, names: [""], lock: false });
  h.run(4000);
  const k = known(heard(bob), id);
  expect([k.ends, k.names, k.go, h.host.teleports.last.went]).toEqual([BOTH, ["Far"], true, 2]);
});

test("an admin's move is cut for a watcher at the end it leaves, who learns only that end", () => {
  const { h, ada, at, A, B } = farPads();
  const near = survivor(h, "bob", { at: { x: at.x + 30, z: at.z - 20 } });
  const there = survivor(h, "cara", { at: { x: at.x + 1130, z: at.z - 20 } });
  put(h, ada, { x: A.x, z: A.z - 20 });
  for (const s of [ada, near, there]) heard(s);
  h.say(ada, `tp ${B.x} ${B.z + 20}`);
  h.run(100);
  const e = h.ent(ada);
  const [n, t, k] = [near, there, ada].map((s) => heard(s));
  const id = n!.find((m) => m.op === TP_BEGIN)!.id;
  expect([known(n!, id).ends, known(t!, id).ends, known(k!, id).ends]).toEqual([TP_END_FROM, TP_END_TO, BOTH]);
  expect([known(n!, id).lock, known(n!, id).go, near.cuts.has(e), there.cuts.has(e)]).toEqual([true, true, true, true]);
});
