import { expect, test } from "bun:test";
import "../../client/core/render/beam-light.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { Healing } from "../../client/core/render/healing.ts";
import { DETAIL, DETAIL_FLOATS, DETAIL_HEAL, DRAW_BLEND, DRAW_EMISSIVE, FramePacket } from "../../client/core/render/packet.ts";
import type { Frame } from "../../client/core/render/pass.ts";
import { ClientSession, RemoteSample } from "../../client/core/session.ts";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { makeHandle } from "../../shared/ids.ts";
import { BitWriter } from "../../shared/net/codec.ts";
import { EVENT_HEAL, HEAL_TARGETS, S_EVENT } from "../../shared/net/protocol.ts";
import type { Connection } from "../../shared/net/transport.ts";
import { flatWorld } from "../fixtures/world.ts";

function setup() {
  const world = flatWorld(), reg = world.reg;
  const conn: Connection = { open: true, send() {}, close() {}, onMessage: null, onClose: null };
  const session = new ClientSession(conn, { name: "healing", key: new Uint8Array(16), registry: reg, resolveMap: () => null });
  const cam = new Camera(), remote = new RemoteSample(), packet = new FramePacket(), fx = new Healing(reg);
  cam.x = 50; cam.y = 4; cam.z = 40;
  cam.update();
  remote.count = 2;
  remote.id.set([2, 4]); remote.gen.set([7, 10]);
  remote.kind.set([world.kind("core:daeodon"), world.kind("core:parasaur")]);
  remote.x.set([50, 54]); remote.z.set([50, 48]);
  const f = { world, cam, remote, packet, tier: tierOf("medium") } as unknown as Frame;
  function send(radius = 12, n = 1, handle = makeHandle(4, 10)) {
    const w = new BitWriter(32);
    w.u8(S_EVENT); w.u8(EVENT_HEAL); w.u32(makeHandle(2, 7)); w.f32(radius); w.u8(n); w.u32(handle);
    conn.onMessage!(0, w.bytes());
  }
  function cards(now: number) {
    f.now = now;
    fx.prepare(f, session);
    packet.detailCount = 0;
    fx.write(packet);
    return Array.from({ length: packet.detailCount }, (_, i) => {
      const at = i * DETAIL_FLOATS, flags = packet.detailWords[at + DETAIL.misc]!;
      return { flag: flags >>> 8 & 255, style: flags >>> 24, alpha: flags >>> 16 & 255,
        x: packet.details[at]! + cam.x, y: packet.details[at + 1]! + cam.y, z: packet.details[at + 2]! + cam.z };
    });
  }
  return { session, send, cards, remote, f, world, fx };
}

test("healing follows the mount and lights only the recipients of a paid pulse", () => {
  const { send, cards, remote, session, world } = setup();
  send();
  cards(0);
  expect(session.heals).toBeEmpty();
  remote.x[0] = 51;
  const hf = world.hf;
  for (let j = 0; j < hf.nz; j++) for (let i = 0; i < hf.nx; i++) hf.setSample(i, j, (i * hf.cell - 51) / 10);
  const drawn = cards(330), edge = drawn.filter(c => c.style === 0), marks = drawn.filter(c => c.style === 2);
  expect(drawn.every(c => c.flag === DETAIL_HEAL)).toBe(true);
  expect(edge.length).toBeGreaterThan(0);
  expect(edge.every(c => Math.abs(Math.hypot(c.x - 51, c.z - 50) - 12) < .1 && Math.abs(c.y - hf.heightAt(c.x, c.z)) < .15)).toBe(true);
  expect(marks.length).toBeGreaterThan(0);
  expect(marks.every(c => Math.hypot(c.x - 54, c.z - 48) < 2)).toBe(true);
  expect(cards(810).some(c => c.style === 2 && c.alpha > 80)).toBe(true);
  remote.gen[1] = 11;
  expect(cards(850).some(c => c.style === 2)).toBe(false);
  expect(cards(1500).every(c => c.alpha < 32)).toBe(true);
  expect(cards(1600)).toBeEmpty();
});

test("another pulse refreshes one field and a reused healer slot ends it", () => {
  const { send, cards, remote, f } = setup();
  f.tier = tierOf("lowpoly");
  send(); cards(0);
  const edge = cards(330).filter(c => c.style === 0);
  send(); cards(1000);
  const both = cards(1330);
  expect(both.filter(c => c.style === 0)).toHaveLength(edge.length);
  expect(both.length).toBeLessThanOrEqual(f.tier.details.pool / 8);
  remote.gen[0] = 8;
  expect(cards(1400)).toBeEmpty();
});

test("the client ignores malformed healing pulses", () => {
  const { session, send } = setup();
  send(NaN);
  send(12, HEAL_TARGETS + 1);
  send(12, 2);
  expect(session.heals).toBeEmpty();
});

test("overlapping healing fields use one bounded draw on a small screen", () => {
  const { session, f, fx, remote } = setup();
  f.tier = tierOf("lowpoly");
  const calls: number[][] = [];
  Object.assign(f, { put: { drawDetails: (...args: number[]) => calls.push(args) } });
  remote.count = 7;
  for (let i = 0; i < remote.count; i++) {
    remote.id[i] = i; remote.gen[i] = 1;
    remote.x[i] = 50; remote.z[i] = 50; remote.kind[i] = remote.kind[0]!;
    session.heals.push({ healer: makeHandle(i, 1), radius: 12, targets: [makeHandle(0, 1)] });
  }
  f.now = 0;
  fx.prepare(f, session);
  f.now = 400;
  fx.prepare(f, session);
  fx.draw(f);
  expect(fx.count).toBeGreaterThan(0);
  expect(fx.count).toBeLessThanOrEqual(f.tier.details.pool / 8);
  expect(calls.map(c => c.slice(0, 3))).toEqual([[0, fx.count, DRAW_BLEND | DRAW_EMISSIVE]]);
});
