// Survivors' emotes on a server in process (server/emote.ts): played, seen by another client, ended by moving; a pair
// begun only when both ask, the two stood face to face and begun on one tick; a dance joined in step.

import { expect, test } from "bun:test";
import { App } from "../../client/core/app.ts";
import { S_SNAPSHOT } from "../../shared/net/protocol.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { EMOTE_NUMBER, emoteOf } from "../../shared/anim/emotes.ts";
import { AnimState, EMOTE_LEAD, EMOTE_PARTNER } from "../../shared/anim/pose.ts";
import { TAU } from "../../shared/math/scalar.ts";
import { EMOTE_JOIN, EMOTE_PLAY } from "../../server/emote.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { flatMap } from "../fixtures/map.ts";
import { corePack } from "../fixtures/pack.ts";
import { Harness } from "../fixtures/net.ts";
import { camp, proving, survivor } from "../kit/kit.ts";

const num = (id: string) => EMOTE_NUMBER.get(id)!;

/** Two survivors standing `apart` metres from each other on open ground. */
function two(apart = 2) {
  const { h, ada: a, at } = camp({ place: proving(), name: "Ana" });
  const b = survivor(h, "Bo", { at: { x: at.x + apart, z: at.z } });
  h.run(500);
  return { h, a, b, ea: h.ent(a), eb: h.ent(b) };
}

/** The emote as entity `e`'s word unpacks it. */
const emoteOfEnt = (h: Harness, e: number) => {
  const st = new AnimState();
  st.unpackEmote(h.world.ents.emote[e]!);
  return st;
};

test("an emote plays, reaches another client in the view, and a whole-body one ends when the body moves", () => {
  const { h, a, b, ea } = two();
  a.emote(EMOTE_PLAY, num("robot"));
  h.run(300);
  expect(emoteOfEnt(h, ea).emote).toBe(num("robot"));
  // The other client draws Ana dancing: her emote word is in what Bo's view samples.
  const r = new RemoteSample();
  b.sampleRemote(r);
  const row = [...Array(r.count).keys()].find((i) => r.id[i] === ea);
  expect(row).toBeDefined();
  expect(r.emote[row!]).toBe(h.world.ents.emote[ea]);
  // Moving ends it.
  h.pilots[0]!.moveZ = 1;
  h.run(600);
  h.pilots[0]!.moveZ = 0;
  expect(h.world.ents.emote[ea]).toBe(0);
});

test("a one-shot ends by itself; an upper-body one plays while walking", () => {
  const { h, a, ea } = two();
  a.emote(EMOTE_PLAY, num("wave"));
  h.pilots[0]!.moveZ = 1;
  h.run(400);
  expect(emoteOfEnt(h, ea).emote).toBe(num("wave"));
  h.pilots[0]!.moveZ = 0;
  h.run(3000);
  expect(h.world.ents.emote[ea]).toBe(0);
});

test("a pair begins only when both ask: then face to face, apart as the move wants, on one tick", () => {
  const { h, a, b, ea, eb } = two(2.2);
  const n = num("high_five");
  // Ana asks; Bo is told, and nothing plays yet.
  const before = b.logVersion;
  a.emote(EMOTE_PLAY, n, eb);
  h.run(300);
  expect(h.world.ents.emote[ea]).toBe(0);
  expect(b.log.slice(-(b.logVersion - before)).map((l) => l.text).join(" ")).toContain("would like a high five");
  // Bo answers at Ana.
  b.emote(EMOTE_PLAY, n, ea);
  h.run(200);
  const sa = emoteOfEnt(h, ea), sb = emoteOfEnt(h, eb);
  expect(sa.emote).toBe(n);
  expect(sb.emote).toBe(n);
  expect(sa.emoteStart).toBe(sb.emoteStart);
  expect(sa.emoteRole).toBe(EMOTE_LEAD);
  expect(sb.emoteRole).toBe(EMOTE_PARTNER);
  const ents = h.world.ents;
  const dx = ents.x[eb]! - ents.x[ea]!, dz = ents.z[eb]! - ents.z[ea]!;
  expect(Math.hypot(dx, dz)).toBeCloseTo(emoteOf(n)!.pair!.apart, 1);
  // Each faces the other: +Z is (sin yaw, cos yaw).
  const facing = (e: number) => (ents.yaw[e]! / 65536) * TAU;
  const ya = facing(ea), yb = facing(eb);
  expect(Math.sin(ya) * dx + Math.cos(ya) * dz).toBeGreaterThan(0.6);
  expect(-(Math.sin(yb) * dx + Math.cos(yb) * dz)).toBeGreaterThan(0.6);
  // It plays out and ends for both.
  h.run(3000);
  expect(ents.emote[ea]).toBe(0);
  expect(ents.emote[eb]).toBe(0);
});

test("an invite left unanswered lapses, and a body too far is not asked", () => {
  const { h, a, b, ea, eb } = two(2);
  const n = num("handshake");
  a.emote(EMOTE_PLAY, n, eb);
  h.run(9000);
  b.emote(EMOTE_PLAY, n, ea);
  h.run(300);
  // Bo's answer came too late: it is an invite of its own, and nothing plays.
  expect(h.world.ents.emote[ea]).toBe(0);
  expect(h.world.ents.emote[eb]).toBe(0);
  expect(h.host.emotes.inviteOf(ea)?.from).toBe(eb);
  const far = two(8);
  expect(far.h.host.emotes.request(far.ea, EMOTE_PLAY, n, far.eb)).not.toBe(0);
});

test("joining a dance plays it from the same first tick, in step", () => {
  const { h, a, b, ea, eb } = two(3);
  a.emote(EMOTE_PLAY, num("disco"));
  h.run(1500);
  b.emote(EMOTE_JOIN, 0, ea);
  h.run(300);
  const sa = emoteOfEnt(h, ea), sb = emoteOfEnt(h, eb);
  expect(sb.emote).toBe(num("disco"));
  expect(sb.emoteStart).toBe(sa.emoteStart);
});

test("the console plays emotes by name and lists them by tag", () => {
  const { h, a, ea } = two();
  expect(h.say(a, "emotes dance").join("\n")).toContain("robot");
  h.say(a, "emote cheer");
  expect(emoteOfEnt(h, ea).emote).toBe(num("cheer"));
  expect(h.say(a, "emote moonwalk").join(" ")).toContain('no emote "moonwalk"');
});

test("the owner sees its gesture start and end after missed snapshots", () => {
  const h = new Harness({}, 15, 30, { wild: false, map: writeMap(flatMap()) });
  try {
    const s = h.join("Ada", {}, { manual: true });
    const app = new App(s, h.reg, corePack());
    const run = (ms: number) => h.run(ms, now => app.frame(now, 780, 400));
    run(900);
    const client = h.client(s)!, e = client.ent;
    const forward = client.conn.send.bind(client.conn);
    let missedStart = false, missedEnd = false;
    client.conn.send = (channel, data) => {
      if (data[0] === S_SNAPSHOT) {
        if (h.world.ents.emote[e] && !missedStart) { missedStart = true; return; }
        if (!h.world.ents.emote[e] && missedStart && !missedEnd) { missedEnd = true; return; }
      }
      forward(channel, data);
    };
    s.emote(EMOTE_PLAY, num("wave"));
    run(500);
    expect(missedStart).toBe(true);
    expect(app.scene?.own?.state.emote).toBe(num("wave"));
    expect(app.scene?.own?.state.packEmote()).toBe(h.world.ents.emote[e]!);
    run(2300);
    expect(missedEnd).toBe(true);
    expect(app.scene?.own?.state.emote).toBe(0);
  } finally { h.host.shutdown(); }
});
