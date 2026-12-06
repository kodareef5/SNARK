import type { BitReader } from "../../shared/net/codec.ts";
import { MAX_NAME_BYTES } from "../../shared/net/protocol.ts";

type Member = { name: string; online: boolean; owner: boolean; world: string };
type Alliance = { id: number; name: string; tribes: string[] };
type Offer = { incoming: boolean; team: number; tribe: string; alliance: number; name: string };

export class TribeState {
  team = 0;
  name = "";
  rank = 0;
  members: Member[] = [];
  cap = 0;
  count = 0;
  roster = 0;
  alliances: Alliance[] = [];
  offers: Offer[] = [];
  discord = false;
  invite = "";
  inviteBy = "";
  log: { tick: number; text: string }[] = [];
  version = 0;
}

export function readTribe(t: TribeState, r: BitReader): void {
  const word = () => r.string(MAX_NAME_BYTES * 3);
  const team = r.varint(), name = word(), rank = name ? r.u8() : 0;
  const members: Member[] = [];
  for (let n = name ? r.u8() : 0; n > 0 && !r.overflow; n--) {
    members.push({ name: word(), online: r.bool(), owner: r.bool(), world: "" });
  }
  const cap = r.varint(), count = r.varint(), roster = r.varint();
  const worlds: string[] = [];
  for (let n = r.u8(); n > 0 && !r.overflow; n--) worlds.push(r.string(96 * 3));
  for (const member of members) {
    const world = worlds[r.u8()];
    if (world === undefined) return;
    member.world = world;
  }
  const alliances: Alliance[] = [], groups = r.u8();
  if (groups > 32) return;
  for (let i = 0; i < groups && !r.overflow; i++) {
    const id = r.varint(), name = word(), tribes: string[] = [];
    for (let n = r.varint(); n > 0 && !r.overflow; n--) tribes.push(word());
    alliances.push({ id, name, tribes });
  }
  const offers: Offer[] = [];
  for (let n = r.varint(); n > 0 && !r.overflow; n--) {
    offers.push({ incoming: r.bool(), team: r.varint(), tribe: word(), alliance: r.varint(), name: word() });
  }
  const discord = r.bool(), invite = word(), inviteBy = invite ? word() : "";
  if (r.overflow) return;
  if (t.team !== team || !name) t.log = [];
  Object.assign(t, { team, name, rank, members, cap, count, roster, alliances, offers, discord, invite, inviteBy });
  t.version++;
}

export function readTribeLog(t: TribeState, r: BitReader): void {
  const count = r.u8(), log: TribeState["log"] = [];
  if (count > 40) return;
  for (let i = 0; i < count && !r.overflow; i++) log.push({ tick: r.u32(), text: r.string(160 * 3) });
  if (!r.overflow) t.log = log;
}
