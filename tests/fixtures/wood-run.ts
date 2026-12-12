// A survivor in the grove with hatchets and a home box, for Sir. EE's wood run (server/ee/jobs.ts), and what a test
// reads of it: his lines, the box's stacks, the load.

import { eeNews } from "../../client/core/hud/ee-late.ts";
import type { EeTold } from "../../client/core/led-load.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { EE, type EeState } from "../../server/ee/ee.ts";
import type { Client } from "../../server/game.ts";
import type { EntityRecord } from "../../server/records.ts";
import type { EeNews } from "../../shared/net/ee.ts";
import { TEXT_LOCAL } from "../../shared/net/protocol.ts";
import { camp, id, pilot, put, record, type Camp, type CampOptions, type Place, type Spot } from "../kit/kit.ts";
import { grove } from "./gather.ts";
import type { Harness } from "./net.ts";

let place: Place | null = null;

/** The grove (gather.ts): its trees stand from z = 72 to 96, and its spawn point is 20 m off them at z = 116. */
export function grovePlace(): Place {
  return (place ??= { map: grove(), at: (h) => h.world.spawn });
}

/** What he said to `s`, oldest first, without his name. */
export function said(s: ClientSession): string[] {
  return s.log.filter((l) => l.channel === TEXT_LOCAL && l.text.startsWith("Sir. EE: ")).map((l) => l.text.slice(9));
}

/** What `s`'s page was last told of him (OWN_EE), with his job and his home box read out. */
export function told(s: ClientSession): EeTold & EeNews {
  return { ...s.ee!, ...eeNews(s.ee) };
}

/** Sets a storage box of `s`'s down at a spot and leaves `s` 3 m from it, looking at it. Its ref. */
export function setBox(h: Harness, s: ClientSession, at: Spot, kind = "storage_box"): number {
  put(h, s, { x: at.x, z: at.z - 3 });
  Object.assign(pilot(h, s), { yaw: 0, pitch: -0.4 });
  h.run(200);
  const answer = h.say(s, `place ${kind}`);
  if (!answer[0]?.startsWith("placed ")) throw new Error(`no ${kind} at ${at.x}, ${at.z}: ${answer.join(" / ")}`);
  const ref = h.host.containers.builtAhead(h.client(s)!);
  if (ref < 0) throw new Error(`${s.name} does not look at the ${kind} it set down`);
  return ref;
}

/** Stone of so many kilograms in `s`'s bag, so that a load is full after a few swings. */
export function ballast(h: Harness, s: ClientSession, kg: number): void {
  const n = Math.round(kg / h.reg.weight[id("stone")]!);
  if (h.host.items.mint(record(h, s), id("stone"), n) !== n) throw new Error(`${s.name} has no room for ${kg} kg of stone`);
  h.run(100);
}

/** What `box` holds, by item name, as the ledger counts it. */
export function boxOf(h: Harness, box: EntityRecord): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [item, n] of h.host.items.held(box)) out[h.reg.ids[item]!.replace("core:", "")] = n;
  return out;
}

export interface Woods extends Camp {
  c: Client;
  st: EeState;
  /** The home box: its record and its ref. */
  box: EntityRecord;
  ref: number;
  /** Where ada stands, 12 m from the trees: the box is `off` metres further from them. */
  site: Spot;
}

/** `s` sets a storage box of its own down at a spot and makes it its home box. */
export function homeBox(h: Harness, s: ClientSession, at: Spot): { box: EntityRecord; ref: number } {
  const ref = setBox(h, s, at);
  const answer = h.say(s, "ee box");
  if (!answer[0]?.startsWith("Sir. EE will store what he gathers in this")) throw new Error(`ee box: ${answer.join(" / ")}`);
  return { box: h.host.records.byPid.get(record(h, s).own(EE).home)!, ref };
}

/** Ada in the grove with two hatchets, standing 12 m from its trees, and a storage box of hers `off` metres behind her her home box. */
export function woods(o: CampOptions & { off?: number } = {}): Woods {
  const made = camp({ place: grovePlace(), items: { hatchet: 2 }, ...o });
  const { h, ada, me } = made, site = { x: made.at.x, z: made.at.z - 8 };
  const { box, ref } = homeBox(h, ada, { x: site.x, z: site.z + (o.off ?? 30) });
  put(h, ada, site);
  h.run(200);
  return { ...made, c: h.client(ada)!, st: me.own(EE), box, ref, site };
}

/** A hut: its door's ref, and the kinds its door has shut and open. */
export interface Hut {
  door: number;
  shut: number;
  open: number;
}

/** A six metre hut with a shut wooden door toward the grove or on the far side. */
export function hut(h: Harness, team: number, at: Spot, far = false): Hut {
  const y = h.world.hf.heightAt(at.x, at.z), structs = h.world.structs, side = far ? 3 : -3;
  const add = (kind: string, x: number, up: number, z: number, yaw: number): number => {
    const ref = structs.add(id(kind), x, y + up, z, yaw, team, 1000);
    if (ref < 0) throw new Error(`no room for a ${kind} at ${x}, ${z}`);
    return ref;
  };
  for (const o of [-1.5, 1.5]) {
    add("wall_wood", at.x + o, 1.5, at.z - side, 0);
    add("wall_wood", at.x - 3, 1.5, at.z + o, 16384);
    add("wall_wood", at.x + 3, 1.5, at.z + o, 16384);
  }
  add("wall_wood", at.x + 1.5, 1.5, at.z + side, 0);
  add("doorframe_wood", at.x - 1.5, 1.5, at.z + side, 0);
  const shut = id("door_wood"), door = add("door_wood", at.x - 1.5, h.reg.halfY[shut]!, at.z + side, 0);
  h.run(100);
  return { door, shut, open: h.reg.opens[shut]! };
}

/** The kind of the piece at `ref` now. */
export function kindAt(h: Harness, ref: number): number {
  return h.world.structs.chunks[ref >>> 16]!.kind[ref & 0xffff]!;
}
