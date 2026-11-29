// The version a client and a server share is a hash of the source that lays out the wire (shared/net/wire.ts): nobody writes it,
// a build gives it to the page, and a server run from source reads its own.

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { builtWire, serverWire, sourceWire, wireFiles } from "../../server/wire.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { EntityView, readViewDelta } from "../../shared/net/view.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { ANIM_ACTION_BITS } from "../../shared/anim/pose.ts";
import { PROTOCOL_VERSION, REJECT_VERSION, S_REJECT, readBody, stampWire, writeBody, writeHello } from "../../shared/net/protocol.ts";
import { JACK_WIND, packSeatMove } from "../../shared/anim/reactions.ts";
import { Body } from "../../shared/sim/character.ts";
import { DOOR_SLOT } from "../../shared/sim/seats.ts";
import { CH_RELIABLE } from "../../shared/net/transport.ts";
import { wireOf } from "../../shared/net/wire.ts";
import { Harness, testKey } from "../fixtures/net.ts";

const root = join(import.meta.dir, "../..");
const names = wireFiles(root);
const read = (name: string): string => readFileSync(join(root, name), "utf8");
const dir = mkdtempSync(join(tmpdir(), "snark-wire-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

for (const bad of ["unknown seat move", "door on a survivor", "two reactions"] as const) {
  test(`a view update rejects ${bad}`, () => {
    const base = new EntityView(), w = new BitWriter(64);
    base.push(0, 1, 1, 0, 0, 0, 0, 1, 0);
    w.varint(1); w.varint(0);
    if (bad === "door on a survivor") { w.varint(4); w.u8(255); }
    else {
      w.varint(8); w.bits(bad === "unknown seat move" ? 7 : JACK_WIND, 3);
      w.bool(true); w.bits(0, 2); w.bits(15, 6); w.bool(false);
      w.bits(0, 2); w.bits(0, 5); w.bool(bad === "two reactions");
      if (bad === "two reactions") {
        w.bits(0, ANIM_ACTION_BITS); w.bool(false); w.bool(false); w.bool(true); w.u32(1);
      }
      w.bool(false);
    }
    expect(readViewDelta(new BitReader(w.bytes()), base, new EntityView())).toBe(false);
  });
}

test("the owner's snapshot carries the door slot and the full pull word", () => {
  const body = new Body(), seen = new Body(), writer = new BitWriter(512);
  body.seat = 51; body.seatGen = 3456; body.seatSlot = DOOR_SLOT + 3;
  body.react = packSeatMove(JACK_WIND, 252, 30, .75, -.5); body.reactTicks = 30;
  writeBody(writer, body);
  const reader = new BitReader(writer.bytes());
  readBody(reader, seen);
  expect(reader.overflow || writer.overflow).toBe(false);
  expect([seen.seat, seen.seatGen, seen.seatSlot, seen.react, seen.reactTicks])
    .toEqual([51, 3456, DOOR_SLOT + 3, body.react, 30]);
});

test("the wire version changes with any source that lays out the wire", () => {
  const own = wireOf(names, read);
  expect(own).toBe(sourceWire(root)!);
  expect(own).toBe(wireOf(names.map((n) => n.replaceAll("/", "\\")).reverse(), (n) => read(n).replaceAll("\n", "\r\n")));
  // A writer in server/ and its reader in client/core lay out bytes too: a field widened in both must be a new version.
  for (const changed of ["shared/net/protocol.ts", "shared/sim/character.ts", "shared/world/mapfile.ts", "server/own.ts", "client/core/session.ts"]) {
    expect(names).toContain(changed);
    expect([changed, wireOf(names, (n) => (n === changed ? `${read(n)}\n` : read(n))) === own]).toEqual([changed, false]);
  }
  expect(wireOf([...names, "shared/net/new.ts"], (n) => (n === "shared/net/new.ts" ? "" : read(n)))).not.toBe(own);
  // What is no source is not read.
  expect(wireOf([...names, "server/notes.md"], (n) => (n === "server/notes.md" ? "words" : read(n)))).toBe(own);
});

test("a server without its source takes its client's wire version", () => {
  const own = sourceWire(root)!;
  const client = join(dir, "dist");
  mkdirSync(client);
  expect([sourceWire(dir), builtWire(client)]).toEqual([null, null]);
  expect(() => serverWire(client, dir)).toThrow("to take the wire version from");
  // A folder of client files with no word of its build, as a test's, is not called stale.
  expect(serverWire(client, root)).toEqual({ wire: own, stale: false });
  writeFileSync(join(client, "build.json"), JSON.stringify({ commit: "abc", wire: own + 1 }));
  expect(serverWire(client, root)).toEqual({ wire: own, stale: true });
  expect(serverWire(client, dir)).toEqual({ wire: own + 1, stale: false });
  writeFileSync(join(client, "build.json"), JSON.stringify({ commit: "abc", wire: own }));
  expect(serverWire(client, root)).toEqual({ wire: own, stale: false });
});

// A script that takes a built file's version, spelt apart so that the check's rule on imports reads it as text.
const SAYS = `${"imp" + "ort"} { PROTOCOL_VERSION } from "./protocol.js"; console.log(PROTOCOL_VERSION);`;

test("a build gives the page its version, and source that is not built holds none", async () => {
  const versionOf = async (define: Record<string, string>): Promise<string> => {
    const built = await Bun.build({ entrypoints: [join(root, "shared/net/protocol.ts")], target: "bun", minify: true, define });
    expect(built.success).toBe(true);
    writeFileSync(join(dir, "protocol.js"), await built.outputs[0]!.text());
    writeFileSync(join(dir, "says.js"), SAYS);
    return Bun.spawnSync([process.execPath, join(dir, "says.js")]).stdout.toString().trim();
  };
  expect([await versionOf({ __WIRE__: "123456789" }), await versionOf({})]).toEqual(["123456789", "0"]);
});

test("a page built from other source is refused as another version", () => {
  const own = wireOf(names, read);
  // A field widened in the server's writer alone, as a build of other source would have it.
  const other = wireOf(names, (n) => (n === "server/own.ts" ? `${read(n)}// a wider field\n` : read(n)));
  expect(other).not.toBe(own);
  const before = PROTOCOL_VERSION;
  // As a server started from this source is stamped (server/main.ts).
  stampWire(own);
  try {
    const h = new Harness({}, 1, 60, { clips: NO_CLIPS, rigs: [] });
    const end = h.net.connect();
    const said: number[][] = [];
    end.onMessage = (_ch, data) => said.push([...data]);
    const w = new BitWriter(128);
    writeHello(w, other, h.reg.hash, h.world.anim.set.hash, "stale", 0, testKey("stale"));
    end.send(CH_RELIABLE, w.bytes());
    h.run(100);
    expect([end.open, said, h.server.playerCount]).toEqual([false, [[S_REJECT, REJECT_VERSION]], 0]);
    const ada = h.join("ada");
    h.run(300);
    expect([ada.state, h.server.playerCount]).toEqual(["active", 1]);
    h.host.shutdown();
  } finally {
    stampWire(before);
  }
});
