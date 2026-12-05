// A desk's sky eye for the tests (server/sky-eye.ts): a flat map 1,024 m on a side, a tribe with a lit uplink and a desk
// beside its founder, the desk's seat stood in by `sit` (or the real one, by `realSeats`), and a stranger of another tribe. What the
// founder's client is sent is what the tests read: its view, its rows and the events written to its connection.

import uplink from "../../modules/uplink.ts";
import { RemoteSample, type ClientSession } from "../../client/core/session.ts";
import { eyeOf } from "../../client/core/uplink.ts";
import type { Client } from "../../server/game.ts";
import { LOOK_BYTES } from "../../shared/anim/look.ts";
import { EYE_LIVE } from "../../shared/net/eye.ts";
import { CMD_EYE, CMD_STRUCT, RESULT_OK, RESULT_RATE, S_EVENT } from "../../shared/net/protocol.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { GEAR_COUNT } from "../../shared/sim/entities.ts";
import { STRUCT_LIGHT } from "../../shared/world/upkeep.ts";
import { camp, record, send, survivor, until, type CampOptions } from "../kit/kit.ts";
import type { Place } from "../kit/places.ts";
import { setDown } from "./device-kinds.ts";
import { fieldsModule } from "./fields.ts";
import { flatMap } from "./map.ts";
import type { Harness } from "./net.ts";

/** Where the founder, her dish and her desk stand: far from every place an eye is sent in these tests. */
export const HOME = { x: 120, z: 120 };
const place: Place = { map: writeMap(flatMap(16)), at: () => HOME };

/** Sets entity `e` with its feet at (x, z) on the ground, or at `y`, as a teleport does. */
export function stand(h: Harness, e: number, x: number, z: number, y = h.world.hf.heightAt(x, z)): void {
  h.world.ents.setPosition(e, x, y, z);
  h.world.history.discontinuity(e);
}

/** Whether `s`'s client holds entity `e` in its view, and the name and level it holds it by. */
export function held(s: ClientSession, e: number): { name: string; level: number } | null {
  const seen = new RemoteSample();
  s.sampleRemote(seen);
  const i = [...seen.id.subarray(0, seen.count)].indexOf(e);
  return i < 0 ? null : { name: seen.name[i] ?? "", level: seen.level[i]! };
}

/** What `s`'s client holds of who entity `e` is, or null where it does not hold it. A look is its bytes, or null for none. */
export function whoIs(s: ClientSession, e: number): { name: string; level: number; team: number; look: string | null; worn: boolean; hair: number; colors: number[]; gear: number[] } | null {
  const seen = new RemoteSample();
  s.sampleRemote(seen);
  const i = [...seen.id.subarray(0, seen.count)].indexOf(e);
  if (i < 0) return null;
  const look = seen.hasLook[i] ? seen.look.subarray(i * LOOK_BYTES, (i + 1) * LOOK_BYTES).join(",") : null;
  return { name: seen.name[i] ?? "", level: seen.level[i]!, team: seen.team[i]!, look, worn: seen.hasWardrobe[i] === 1, hair: seen.hairFrom[i]!, colors: [...seen.colors.subarray(i * 6, i * 6 + 6)], gear: [...seen.gear.subarray(i * GEAR_COUNT, (i + 1) * GEAR_COUNT)] };
}

/** Whether `s`'s client holds the structure at `ref` as the server has it. */
export function holdsRow(h: Harness, s: ClientSession, ref: number): boolean {
  const kind = h.world.structs.chunks[Math.floor(ref / 65536)]?.kind[ref & 0xffff] ?? 0;
  return kind !== 0 && s.world!.structs.chunks[Math.floor(ref / 65536)]?.kind[ref & 0xffff] === kind;
}

/** A dish set down `dz` m north of `s`, fed and lit. */
export function litDish(h: Harness, s: ClientSession, dx = 0, dz = 4): number {
  const ref = setDown(h, s, "core:piece_uplink", dx, dz);
  h.host.items.mint(h.host.fixtures.ensure(ref), h.reg.index.get("core:element")!, 2);
  if (send(h, s, CMD_STRUCT, (w) => (w.u32(ref), w.u8(STRUCT_LIGHT))) !== RESULT_OK) throw new Error("the dish did not light");
  h.run(200);
  return ref;
}

export interface EyeCamp {
  h: Harness;
  ada: ClientSession;
  me: Client;
  /** Her tribe's team, and the stranger's. */
  team: number;
  bob: ClientSession;
  blues: number;
  dish: number;
  desk: number;
  fields: ReturnType<typeof fieldsModule>["heard"];
  /** The kind of each S_EVENT written to ada's connection, oldest first. */
  events: number[];
  /** Seats `c` at the desk `desk`, or stands it up with -1, as the desk lane's seat does. */
  sit(c: Client, desk: number): void;
  /** Sends CMD_EYE as `s` and gives the server's code. */
  eye(s: ClientSession, x: number, z: number, f: number): number;
  /** Puts a server setting as an admin would, ada a stranger's viewer again after. */
  setting(name: string, value: string | number | boolean): void;
  /** Gives the eye the desk lane's seat (server/rest.ts) in place of `sit`'s. */
  realSeats(): void;
}

/** A desk of `team` at (x, z). */
export function deskAt(h: Harness, x: number, z: number, team: number): number {
  const k = h.reg.index.get("core:workstation")!;
  return h.world.structs.add(k, x, h.world.hf.heightAt(x, z) + h.reg.halfY[k]!, z, 0, team, 1000);
}

/** The founder of the Reds with a lit dish and a desk she sits at, and bob of the Blues standing in the open far off. */
export function eyeCamp(o: CampOptions & { bob?: { x: number; z: number } } = {}): EyeCamp {
  const fields = fieldsModule();
  const c = camp({ place, tribe: "Reds", items: { piece_uplink: 2 }, ...o, host: { ...o.host, modules: [uplink, fields.def, ...(o.host?.modules ?? [])] } });
  const { h, ada } = c;
  const dish = litDish(h, ada);
  const me = h.client(ada)!;
  const team = record(h, ada).team;
  const e = h.ent(ada), desk = deskAt(h, h.world.ents.x[e]! + 3, h.world.ents.z[e]!, team);
  const bob = survivor(h, "bob", { tribe: "Blues", at: o.bob ?? { x: 900, z: 900 }, gear: ["pistol"] });
  const blues = record(h, bob).team;
  me.admin = false;
  const seats = new Map<Client, number>();
  const real = h.host.skyEye.operating;
  h.host.skyEye.operating = (who) => seats.get(who) ?? -1;
  seats.set(me, desk);
  const events: number[] = [];
  const conn = me.conn, sent = conn.send.bind(conn);
  conn.send = (channel, data) => {
    if (data[0] === S_EVENT) events.push(data[1]!);
    sent(channel, data);
  };
  h.run(300);
  return {
    h, ada, me, team, bob, blues, dish, desk, fields: fields.heard, events,
    sit: (who, at) => void (at < 0 ? seats.delete(who) : seats.set(who, at)),
    eye: (s, x, z, f) => send(h, s, CMD_EYE, (w) => (w.f32(x), w.f32(z), w.u16(f))),
    setting: (name, value) => {
      me.admin = true;
      const said = h.say(ada, `setting ${name} ${value}`);
      me.admin = false;
      if (said.some((l) => /unknown|cannot|refused|not /i.test(l))) throw new Error(said.join(" / "));
    },
    realSeats: () => void (h.host.skyEye.operating = real),
  };
}

/** Opens or moves ada's eye over (x, z), close, and waits until bodies are there and her client holds the bodies sent. */
export function lookAt(c: EyeCamp, x: number, z: number, f = 200): void {
  const code = c.eye(c.ada, x, z, f);
  if (code !== RESULT_OK && code !== RESULT_RATE) throw new Error(`the eye did not open: ${code}`);
  const there = (): boolean => eyeOf(c.ada).state === EYE_LIVE && Math.hypot(eyeOf(c.ada).x - x, eyeOf(c.ada).z - z) < 1;
  if (!until(c.h, there, 10)) throw new Error(`the eye is not live over ${x}, ${z}: ${JSON.stringify(eyeOf(c.ada))}`);
  c.h.run(600);
}
