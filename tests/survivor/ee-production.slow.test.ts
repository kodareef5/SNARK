import { expect, test } from "bun:test";
import { makePlanCommit, writePlanCommit } from "../../shared/net/plan.ts";
import { CMD_PLAN_COMMIT, CMD_SELECT } from "../../shared/net/protocol.ts";
import { encodeBlueprint, makeBlueprint } from "../../shared/world/blueprint.ts";
import { pieceBook, placePieces, planGround } from "../../shared/world/plan.ts";
import { WOOD, giveHammer, house, uploadParts } from "../fixtures/plans.ts";
import { homeBox, hut } from "../fixtures/wood-run.ts";
import { camp, id, put, until } from "../kit/kit.ts";

test("a builder carries a house from storage in at most two trips", () => {
  const { h, at, ada } = camp({ host: { startingCreatures: 0 } });
  const c = h.client(ada)!, { items } = h.host;
  const book = pieceBook(h.reg);
  const bp = makeBlueprint("Pad", "ada", "", house(h.reg, 2, 2, 1, WOOD));
  const encoded = encodeBlueprint(bp, book.forms), placed = placePieces(book, bp, false, 0, [0, 0, 0, 0], 0);
  if (!encoded.ok || !placed.ok) throw new Error("invalid pad");
  const commit = makePlanCommit();
  expect(planGround((x, z) => h.world.hf.heightAt(x, z), h.reg, h.reg.forms, placed.placed, at.x + 24, at.z, 0, 0, commit)).toBe(true);
  giveHammer(h, ada);
  ada.command(CMD_SELECT, (w) => w.u8(7));
  h.run(200);
  uploadParts(h, ada, encoded.bytes);
  ada.command(CMD_PLAN_COMMIT, (w) => writePlanCommit(w, commit));
  h.run(400);
  const plan = [...h.host.plans.byId.values()][0]!;
  const { box } = homeBox(h, ada, { x: at.x - 30, z: at.z });
  for (const k of plan.placed.kind) expect(items.mint(box, h.reg.pieceItem[k]!, 1)).toBe(1);
  h.say(ada, `ee build ${plan.id}`);
  let went = false, visits = 0;
  const done = () => {
    const inReach = h.host.jobs.stores.reached(c, box);
    if (inReach && !went) visits++;
    went = inReach;
    return !h.host.led.has(c);
  };
  expect(until(h, done, 90)).toBe(true);
  expect(c.body.x - at.x).toBeGreaterThan(10);
  expect(plan.left).toBe(0);
  expect(visits).toBeGreaterThan(0);
  expect(visits).toBeLessThanOrEqual(2);
  expect(h.host.ee.state(c)?.queue).toEqual([]);
  expect(items.audit()).toEqual([]);
});

test("At touch range a worker walks around a wall to fetch supplies", () => {
  const { h, at, ada, me } = camp({ host: { startingCreatures: 0 }, rules: { SirEEStorageReach: 0 } });
  const c = h.client(ada)!, { items } = h.host;
  const { box } = homeBox(h, ada, { x: at.x, z: at.z + 3 });
  hut(h, me.team, { x: box.x, z: box.z + 2 }, true);
  put(h, ada, { x: box.x, z: box.z - 2 });
  me.engrams.push(id("engram-pick"));
  items.mint(box, id("thatch"), 15);
  items.mint(me, id("stone"), 1);
  items.mint(me, id("wood"), 1);
  h.say(ada, "ee make pick");
  let entered = false;
  const finishedCraft = () => {
    if (c.open === box.pid && c.body.z > box.z - 1) entered = true;
    return !h.host.led.has(c);
  };
  const done = until(h, finishedCraft, 60);
  expect([done, entered, c.open, items.inv(me).total(id("pick")), items.inv(box).total(id("thatch")), items.audit()]).toEqual([true, true, 0, 1, 5, []]);
  h.host.shutdown();
});
