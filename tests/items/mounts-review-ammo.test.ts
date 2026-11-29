// Review: who may reach a turret's ammunition, and what becomes of it.
import { expect, test } from "bun:test";
import type { BitWriter } from "../../shared/net/codec.ts";
import { BOX_OPEN, BOX_SELF, CMD_MOVE, CMD_STRUCT } from "../../shared/net/protocol.ts";
import { NO_PIN, STRUCT_USE } from "../../shared/world/upkeep.ts";
import { count, id, look, record, survivor } from "../kit/kit.ts";
import { turret, turretCamp } from "../fixtures/turrets.ts";

const ROUND = id("round_advanced_rifle");

test("a stranger may not take the rounds out of another tribe's turret", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds", rules: { TurretsRequirePower: true } });
  const t = turret(h, ada, 0, 3);
  const bob = survivor(h, "bob", { at: { x: at.x + 1.5, z: at.z + 1.5 }, tribe: "Blues" });
  look(h, bob, { x: at.x, y: h.world.hf.heightAt(at.x, at.z + 3) + 0.5, z: at.z + 3 });
  h.run(200);
  let code = -1;
  bob.onResult = (_seq, c) => void (code = c);
  bob.command(CMD_STRUCT, (w) => (w.u32(t.ref), w.u8(STRUCT_USE), w.u16(NO_PIN)));
  h.run(300);
  const inside = h.host.items.inv(t.rec), me = record(h, bob);
  for (let s = 0; s < inside.cap; s++) {
    if (inside.item[s] !== ROUND) continue;
    bob.command(CMD_MOVE, (w: BitWriter) => (w.bits(BOX_OPEN, 1), w.varint(s), w.bits(BOX_SELF, 1), w.varint(h.host.items.inv(me).free()), w.u16(0), w.u16(ROUND)));
    h.run(150);
  }
  h.run(300);
  void code;
  expect(count(h, bob, "round_advanced_rifle")).toBe(0);
  expect(h.host.items.inv(t.rec).total(ROUND)).toBe(200);
});
