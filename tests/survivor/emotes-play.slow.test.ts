import { expect, test } from "bun:test";
import { App } from "../../client/core/app.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { EMOTE_PLAY, EMOTE_STOP } from "../../server/emote.ts";
import { Past } from "../../server/history.ts";
import { Pose } from "../../shared/anim/clip.ts";
import { CHAINS, EMOTE_NUMBER } from "../../shared/anim/emotes.ts";
import { HUMAN, HUMAN_BONES } from "../../shared/anim/human.ts";
import { AnimState, humanPose } from "../../shared/anim/pose.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { S_SNAPSHOT } from "../../shared/net/protocol.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { Harness } from "../fixtures/net.ts";
import { corePack } from "../fixtures/pack.ts";
import { camp, proving, survivor } from "../kit/kit.ts";

const num = (id: string) => EMOTE_NUMBER.get(id)!;

artTest("a chosen bed-edge take reaches a late watcher and stands up on movement", () => {
  const { h, ada: a, at } = camp({ place: proving() });
  const b = survivor(h, "Bo", { at: { x: at.x + 2, z: at.z } });
  const ea = h.ent(a), channel = h.host.emotes, ents = h.world.ents;
  expect(channel.beginChain(ea, "edge", ents.yaw[ea]!, "edge_write")).toBe(true);
  h.run(1600);
  expect(channel.playingOf(ea)).toBe(num("edge_write"));
  const yaw = ents.yaw[ea]!;
  const late = survivor(h, "Charlie", { at: { x: ents.x[ea]! + 3, z: ents.z[ea]! } });
  h.run(500);
  for (const session of [a, b, late]) {
    const sample = new RemoteSample();
    session.sampleRemote(sample);
    const row = Array.from(sample.id.subarray(0, sample.count)).indexOf(ea);
    const word = session === a ? sample.ownEmote : sample.emote[row]!;
    expect(word).toBe(ents.emote[ea]!);
    const then = new Past();
    expect(h.world.history.sample(sample.tick, ea, then)).toBe(true);
    const local = new AnimState(), server = new AnimState();
    local.unpackEmote(word);
    server.unpackEmote(then.emote);
    const joints = (st: AnimState) => {
      const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
      humanPose(h.world.anim, st, sample.tick, pose);
      solve(HUMAN, pose, solved);
      return solved.pos;
    };
    const remote = joints(local), actual = joints(server);
    for (let k = 0; k < remote.length; k += 3) expect(Math.hypot(remote[k]! - actual[k]!, remote[k + 1]! - actual[k + 1]!, remote[k + 2]! - actual[k + 2]!)).toBeLessThan(.06);
  }
  h.pilots[0]!.yaw = 16000;
  h.pilots[0]!.moveZ = 1;
  h.run(200);
  expect(channel.playingOf(ea)).toBe(num("edge_exit"));
  expect(ents.yaw[ea]).toBe(yaw);
  expect(channel.request(ea, EMOTE_PLAY, num("robot"))).not.toBe(0);
  h.run(1200);
  expect(channel.playingOf(ea)).toBe(0);
  h.host.shutdown();
});

test("rewound rays pass over the head of a body that has since stood up", () => {
  const { h, ada, at: spot } = camp({ place: proving() });
  const b = survivor(h, "Bo", { at: { x: spot.x + 2, z: spot.z } });
  const ea = h.ent(ada), eb = h.ent(b);
  const { world } = h, ents = world.ents;
  const hit = (at: number) => h.host.combat.castBodies(eb, ents.x[ea]!, ents.y[ea]! + 1.64, ents.z[ea]! - 3, 0, 0, 1, 6, 0, at);
  h.host.emotes.request(ea, EMOTE_PLAY, num("lie_back"));
  h.run(600);
  const lying = world.tick - 1;
  expect(hit(lying)).toBe(-1);
  h.host.emotes.request(ea, EMOTE_STOP, 0);
  h.run(100);
  expect(hit(world.tick)).toBe(ea);
  expect(hit(lying)).toBe(-1);
  h.host.shutdown();
});

artTest("a bed draws every seated take before the next shuffle", () => {
  const { h, ada } = camp({ place: proving() });
  const ea = h.ent(ada), channel = h.host.emotes;
  expect(channel.request(ea, EMOTE_PLAY, num("rest_sleep"))).not.toBe(0);
  const seen = new Set<number>();
  for (let i = 0; i < 3; i++) {
    expect(channel.beginChain(ea, "edge")).toBe(true);
    h.run(1500);
    seen.add(channel.playingOf(ea));
    channel.request(ea, EMOTE_STOP, 0);
    h.run(1200);
  }
  expect(seen).toEqual(new Set(CHAINS.edge.holds));
  expect(channel.beginChain(ea, "edge")).toBe(true);
  channel.exitChain(ea);
  expect(channel.playingOf(ea)).toBe(num("edge_enter"));
  h.run(1600);
  expect(channel.playingOf(ea)).toBe(num("edge_exit"));
  h.host.shutdown();
});

test("the owner sees its gesture start and end after missed snapshots", () => {
  const pack = corePack();
  const h = new Harness({}, 15, 30, { wild: false, map: writeMap(flatMap()), clips: pack.clips, rigs: pack.header.rigs });
  try {
    const s = h.join("Ada", {}, { manual: true });
    const app = new App(s, h.reg, pack);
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
