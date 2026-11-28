// OWN_TALK and CMD_TALK on the wire: what a session reads is the server's panel, sent only when it changes.

import { expect, test } from "bun:test";
import { readTalk } from "../../client/core/talk.ts";
import { BitReader } from "../../shared/net/codec.ts";
import type { Scene } from "../../shared/cast/catalogue.ts";
import { OWN_TALK, RESULT_STALE, S_OWN, CMD_TALK } from "../../shared/net/protocol.ts";
import { Harness } from "../fixtures/net.ts";
import { send } from "../kit/kit.ts";

const VENDOR: Scene = {
  id: "test:vendor", name: "vendor", about: "", place: { tags: ["plaza"] }, tags: ["social"], needs: ["walk", "emote", "speech"], weight: 0, cooldown: 60, most: 900,
  roles: [{ role: "a", archetypes: ["cast:vendor"], count: [1, 1] }], script: { a: [{ do: "wait", s: [600, 600] }, { do: "leave" }] },
};

test("a talk is sent whole when it opens and changes, and as one empty number when it ends", () => {
  const h = new Harness({}, 1, 60, { dev: true, cast: { activity: 0, hostility: 0 } });
  const ada = h.join("ada");
  h.run(800);
  const sent: Uint8Array[] = [];
  const peer = h.ends[0]!.peer, out = peer.send.bind(peer);
  peer.send = (channel, data) => {
    if (data[0] === S_OWN && data[1] === OWN_TALK) sent.push(data.slice());
    out(channel, data);
  };
  const host = h.host.cast, c = h.client(ada)!;
  host.cast.library([...host.situations, VENDOR]);
  const s = host.cast.play("test:vendor", { x: c.body.x + 2, z: c.body.z }, { now: true })!;
  h.run(500);
  expect(sent.length).toBe(0);
  const pid = s.parts[0]!.pid!;
  expect(host.talk.use({ name: "ada", x: c.body.x, z: c.body.z }, pid)).toBe("");
  h.run(300);
  expect(sent.length).toBe(1);
  const t = readTalk(new BitReader(sent[0]!.subarray(2)))!;
  const panel = host.talk.panel("ada")!;
  expect(t).toEqual({ serial: panel.serial, speaker: h.world.ents.handleOf(h.host.records.entOf.get(pid)!), name: panel.name, line: panel.line, options: panel.options });
  expect(ada.talk).toEqual(t);
  // Four answers, a name and a line: well under the size of a pin list.
  expect(sent[0]!.length).toBeLessThan(400);
  // Nothing changes while it stands open.
  h.run(3000);
  expect(sent.length).toBe(1);
  // An answer named by an old number is refused.
  expect(send(h, ada, CMD_TALK, (w) => (w.varint(t.serial + 1), w.u8(0)))).toBe(RESULT_STALE);
  host.talk.close("ada");
  h.run(300);
  expect(sent.map((m) => m.length)).toEqual([sent[0]!.length, 3]);
  expect(ada.talk).toBeNull();
});
