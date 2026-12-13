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
import { ANIM_ACTION_BITS, CUE_BITS, CUE_DOWN, CUE_EE_LEADS, CUE_EE_OUT } from "../../shared/anim/pose.ts";
import { PROTOCOL_VERSION, REJECT_VERSION, S_REJECT, S_SNAPSHOT, readBody, stampWire, writeBody, writeHello } from "../../shared/net/protocol.ts";
import { JACK_WIND, packSeatMove } from "../../shared/anim/reactions.ts";
import { Body } from "../../shared/sim/character.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { DOOR_SLOT } from "../../shared/sim/seats.ts";
import { CH_RELIABLE } from "../../shared/net/transport.ts";
import { wireOf } from "../../shared/net/wire.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { Harness, testKey } from "../fixtures/net.ts";
import { yard } from "../kit/places.ts";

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

/** The keys a tick was stepped with, as an input carries them. */
type Keys = [x: number, z: number, yaw: number, pitch: number, buttons: number];

/**
 * Ada walks round the yard's wall while bob watches from the side: led by the server, or with `keys` given her as her own
 * input for each tick. With `fly` she wears the flight suit and the trip is 72 m, flown over the wall. `shown` has
 * Sir. EE lead her, as a trip asked of him does. Returns every snapshot bob was sent, the keys each tick stepped her
 * with, how far she went, and the ticks she was off the ground.
 */
function watchedWalk(keys: ReadonlyMap<number, Keys> | null, fly = false, shown = false): { sent: number[][]; stepped: Map<number, Keys>; went: number; aloft: number } {
  const h = new Harness({}, 1, 60, { dev: true, wild: false, map: yard().map! });
  try {
    const ada = h.join("ada"), bob = h.join("bob");
    h.run(500);
    for (const s of [ada, bob]) s.text("enablecheats");
    h.run(300);
    bob.text("tp 120 132");
    if (fly) ada.text("armor meridian");
    h.run(500);
    const c = h.client(ada)!, e = h.ent(ada), ents = h.world.ents;
    const sent: number[][] = [], stepped = new Map<number, Keys>();
    const end = h.ends[1]!, heard = end.onMessage!;
    end.onMessage = (channel, data) => {
      if (data[0] === S_SNAPSHOT) sent.push([...data]);
      heard(channel, data);
    };
    const tick = h.server.tick.bind(h.server);
    const held = (): Keys => [c.heldX, c.heldZ, c.heldYaw, c.heldPitch, c.heldButtons];
    // A led tick's keys are read as its body steps: a lead that ends in the tick lets go of them before the tick is over.
    const told = h.server.players.ledStepped!;
    h.server.players.ledStepped = (who, dx, dz, moves) => {
      stepped.set(h.world.tick, held());
      told(who, dx, dz, moves);
    };
    let aloft = 0;
    h.server.tick = () => {
      const k = keys?.get(h.world.tick + 1);
      if (k) c.inputs.set(h.world.tick + 1, ...k);
      tick();
      if (!stepped.has(h.world.tick)) stepped.set(h.world.tick, held());
      if ((ents.flags[e]! & F_GROUNDED) === 0) aloft++;
    };
    const from = ents.z[e]!;
    if (!keys) {
      expect(h.host.led.take(c)).toBe("");
      expect(h.host.led.go(c, 128, NaN, fly ? 200 : 142, { run: true, fly })).toBe("");
      expect(h.host.led.flying(c)).toBe(fly);
      if (shown) h.host.ee.leads(c, "the far side");
    }
    h.run(fly ? 6000 : 4000);
    return { sent, stepped, went: ents.z[e]! - from, aloft };
  } finally {
    h.host.shutdown();
  }
}

test("a watcher is sent the same bytes of a led body as of one played by its keys, and with Sir. EE shown the cue word more", () => {
  const led = watchedWalk(null);
  expect(led.went).toBeGreaterThan(12);
  const played = watchedWalk(led.stepped);
  expect(played.went).toBe(led.went);
  expect(played.sent.length).toBeGreaterThan(100);
  expect(played.sent).toEqual(led.sent);
  // His two bits change as he takes the body and as he gives it back. A snapshot sent before the watcher has acknowledged
  // a change carries the cue word, the action beside it, and the row of a body standing, which is else left out: at the
  // most as much again as the word. Every other snapshot is the same bytes.
  const shown = watchedWalk(null, false, true);
  expect([shown.went, shown.sent.length]).toEqual([led.went, led.sent.length]);
  const word = 2 * Math.ceil(CUE_BITS / 8) + Math.ceil(ANIM_ACTION_BITS / 8);
  let longer = 0;
  for (const [k, bytes] of shown.sent.entries()) {
    const plain = led.sent[k]!;
    if (bytes.length === plain.length && bytes.every((b, i) => b === plain[i])) continue;
    longer++;
    expect(bytes.length - plain.length, `snapshot ${k}`).toBeGreaterThanOrEqual(0);
    expect(bytes.length - plain.length, `snapshot ${k}`).toBeLessThanOrEqual(word);
  }
  expect(longer).toBeGreaterThan(0);
  expect(longer).toBeLessThan(shown.sent.length / 10);
});

test("a watcher who comes later is sent a survivor's companion bits with the body, and they are not read as a mating", () => {
  const h = new Harness({}, 1, 60, { dev: true, wild: false });
  try {
    const ada = h.join("ada");
    h.run(500);
    expect(h.say(ada, "ee call")).toHaveLength(1);
    const e = h.ent(ada), ents = h.world.ents;
    expect(ents.cue[e]! & CUE_EE_OUT).toBe(CUE_EE_OUT);
    // Bob is of no tribe of hers: another tribe's mating is shown him as begun, which on a survivor is CUE_DOWN.
    const bob = h.join("bob");
    h.run(500);
    const view = new RemoteSample();
    const seen = (): number => {
      bob.sampleRemote(view);
      const i = view.id.subarray(0, view.count).indexOf(e);
      return i < 0 ? -1 : view.cue[i]! & (CUE_EE_OUT | CUE_EE_LEADS | CUE_DOWN);
    };
    expect(seen()).toBe(CUE_EE_OUT);
    h.host.ee.dismiss(h.client(ada)!);
    h.run(300);
    expect(seen()).toBe(0);
  } finally {
    h.host.shutdown();
  }
});

test("a watcher is sent the same bytes of a led flight as of the same keys played", () => {
  const led = watchedWalk(null, true);
  expect(led.went).toBeGreaterThan(60);
  expect(led.aloft).toBeGreaterThan(60);
  const played = watchedWalk(led.stepped, true);
  expect([played.went, played.aloft]).toEqual([led.went, led.aloft]);
  expect(played.sent.length).toBeGreaterThan(150);
  expect(played.sent).toEqual(led.sent);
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
  // Told to keep its client, it speaks the client's version.
  expect(serverWire(client, root, true)).toEqual({ wire: own + 1, stale: false });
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
