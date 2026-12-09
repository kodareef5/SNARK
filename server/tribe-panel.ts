// The tribe panel and console share each action and its reply.

import type { BitReader } from "../shared/net/codec.ts";
import * as P from "../shared/net/protocol.ts";
import { allianceAction } from "./commands/alliance.ts";
import type { Client } from "./game.ts";
import type { Host } from "./host.ts";
import type { EntityRecord } from "./records.ts";
import { idText } from "./survivor-ids.ts";
import { maskedWebhook, testWords } from "./discord/webhook.ts";
import { INVITE_RANGE, TRIBE_UNWRITTEN } from "./tribes.ts";

export type TribeReply = [code: number, text: string];

type TribeAction =
  | { op: typeof P.TRIBE_FOUND | typeof P.TRIBE_RENAME; name: string }
  | { op: typeof P.TRIBE_INVITE; entity: number }
  | { op: typeof P.TRIBE_KICK; roster: number; index: number }
  | { op: typeof P.TRIBE_KICK; name: string }
  | { op: typeof P.TRIBE_DISCORD; url: string | null }
  | { op: typeof P.TRIBE_LOG; watch: boolean }
  | { op: typeof P.TRIBE_ALLY_PROPOSE; entity: number; alliance: number; name: string }
  | { op: typeof P.TRIBE_ALLY_ACCEPT | typeof P.TRIBE_ALLY_DECLINE | typeof P.TRIBE_ALLY_LEAVE; id: number }
  | { op: typeof P.TRIBE_ACCEPT | typeof P.TRIBE_DECLINE | typeof P.TRIBE_LEAVE | typeof P.TRIBE_DISCORD_TEST };

function result(why: string, done: string): TribeReply {
  return why ? [P.RESULT_DENIED, why] : [P.RESULT_OK, done];
}

function discordLog(host: Host, rec: EntityRecord, mode: "status" | "test" | "set", url = ""): TribeReply {
  if (!host.tribes.of(rec)) return [P.RESULT_DENIED, "You are not in a tribe."];
  const store = host.tribes.book!;
  const team = rec.team;
  const owner = idText(rec);
  const denied: TribeReply = [P.RESULT_DENIED, "Only the tribe's owner can do that."];
  try {
    const current = store.hook(team)?.webhook ?? "";
    if (mode === "status") {
      const masked = maskedWebhook(current);
      return [P.RESULT_OK, masked ? `The tribe log's Discord webhook is ${masked}.` : "The tribe has no Discord webhook."];
    }
    if (!owner || store.row(team)?.owner_id !== owner) return denied;
    if ((mode === "test" || url) && !host.rules.on("TribeLogDiscord")) return [P.RESULT_DENIED, "This world has turned off tribe logs to Discord."];
    if (mode === "test") {
      if (!current) return [P.RESULT_DENIED, "The tribe has no Discord webhook."];
      // Discord answers after this reply: the owner gets its answer as a notice, and the panel in the tribe log.
      void host.tribeDiscord.test(team).then((sent) => {
        const c = host.game.clients.find((s) => s?.active && !s.closed && s.pid === rec.pid);
        if (c) host.game.sendText(c, P.TEXT_NOTICE, testWords(sent));
        host.tribes.writeLog(team, testWords(sent), "discord");
      });
      return [P.RESULT_OK, "The tribe log is sending a test line to Discord."];
    }
    if (url && !maskedWebhook(url)) return [P.RESULT_INVALID, "Give a Discord webhook URL."];
    if (!store.setHook(team, owner, url)) return denied;
    if (!url || url !== current) host.tribeDiscord.forget(team);
    host.tribes.panel.refresh(team);
    if (!url) return [P.RESULT_OK, "The tribe log's Discord webhook is off."];
    host.tribes.writeLog(team, `${rec.name} sent the tribe log to Discord.`);
    return [P.RESULT_OK, "The tribe log now goes to Discord."];
  } catch {
    return [P.RESULT_DENIED, "The tribe's Discord webhook could not be read or changed just now."];
  }
}

function nearby(c: Client, to: Client): boolean {
  const dx = to.body.x - c.body.x;
  const dy = to.body.y - c.body.y;
  const dz = to.body.z - c.body.z;
  return c.ent >= 0 && dx * dx + dy * dy + dz * dz <= INVITE_RANGE * INVITE_RANGE;
}

function kickFromRoster(host: Host, rec: EntityRecord, number: number, index: number): TribeReply {
  const tribes = host.tribes, book = tribes.book;
  const kick = (): TribeReply => {
    const tribe = tribes.of(rec);
    if (!tribe) return [P.RESULT_DENIED, "you are not in a tribe"];
    if (tribe.owner !== rec.pid || (book && book.row(tribe.id)?.owner_id !== idText(rec))) {
      return [P.RESULT_DENIED, "only the tribe's owner may put a member out"];
    }
    const roster = tribes.panel.roster(rec.team, true);
    if (roster.rosterNumber !== number) return [P.RESULT_STALE, "The tribe roster changed. Choose a member again."];
    const member = roster.members[index];
    if (!member) return [P.RESULT_INVALID, "There is no member at that place in the roster."];
    const why = tribes.kick(rec, member);
    if (why === TRIBE_UNWRITTEN) throw new Error(why);
    return result(why, `${member.name} is out of the tribe.`);
  };
  // The register keeps another world from changing the roster between the check and removal.
  return book ? book.transaction(kick) : kick();
}

export function tribeAction(host: Host, c: Client, action: TribeAction): TribeReply {
  const rec = host.records.byPid.get(c.pid);
  if (!rec) return [P.RESULT_DENIED, "this needs a survivor; you have none right now"];
  const tribes = host.tribes;
  switch (action.op) {
    case P.TRIBE_FOUND: {
      const why = tribes.create(rec, action.name);
      return result(why, `You founded ${tribes.of(rec)?.name}. Everything you own is the tribe's.`);
    }
    case P.TRIBE_INVITE:
    case P.TRIBE_ALLY_PROPOSE: {
      const to = host.game.clients.find(t => t?.active && !t.closed && t.ent >= 0 && t.ent === action.entity);
      const target = to && host.records.byPid.get(to.pid);
      if (!to || !target) return [P.RESULT_STALE, "That survivor is no longer here."];
      if (action.op === P.TRIBE_INVITE) return result(tribes.invite(rec, target, nearby(c, to)), `You invited ${target.name}.`);
      if (tribes.book?.row(target.team)?.owner_id !== idText(target)) return [P.RESULT_DENIED, "Face the other tribe's owner."];
      const words = [`#${target.team}`];
      if (action.alliance) words.push("in", `#${action.alliance}`);
      else if (action.name) words.push("as", action.name);
      return allianceAction(host, rec, "propose", words);
    }
    case P.TRIBE_ACCEPT: {
      const why = tribes.accept(rec);
      return result(why, `You joined ${tribes.of(rec)?.name}. Everything you owned is the tribe's.`);
    }
    case P.TRIBE_DECLINE:
      return result(tribes.decline(rec), "You declined.");
    case P.TRIBE_LEAVE: {
      const name = tribes.of(rec)?.name;
      return result(tribes.leave(rec), `You left ${name}. What you had there stays with the tribe.`);
    }
    case P.TRIBE_KICK: {
      if ("name" in action) return result(tribes.kick(rec, action.name), `${action.name} is out of the tribe.`);
      return kickFromRoster(host, rec, action.roster, action.index);
    }
    case P.TRIBE_RENAME: {
      const why = tribes.rename(rec, action.name);
      return result(why, `The tribe is now ${tribes.of(rec)?.name}.`);
    }
    case P.TRIBE_LOG:
      if (action.watch && !tribes.of(rec)) return [P.RESULT_DENIED, "You are in no tribe, so there is no log."];
      tribes.panel.watchLog(c, action.watch ? rec.team : 0);
      return [P.RESULT_OK, ""];
    case P.TRIBE_DISCORD:
      return action.url === null ? discordLog(host, rec, "status") : discordLog(host, rec, "set", action.url);
    case P.TRIBE_DISCORD_TEST:
      return discordLog(host, rec, "test");
    case P.TRIBE_ALLY_ACCEPT:
      return allianceAction(host, rec, "accept", [`#${action.id}`]);
    case P.TRIBE_ALLY_DECLINE:
      return allianceAction(host, rec, "decline", [`#${action.id}`]);
    case P.TRIBE_ALLY_LEAVE:
      return allianceAction(host, rec, "leave", [`#${action.id}`]);
  }
}

function readAction(r: BitReader): TribeAction | null {
  const op = r.u8();
  switch (op) {
    case P.TRIBE_FOUND:
    case P.TRIBE_RENAME:
      return { op, name: r.string(P.MAX_TEXT_BYTES) };
    case P.TRIBE_INVITE:
      return { op, entity: r.varint() - 1 };
    case P.TRIBE_KICK:
      return { op, roster: r.varint(), index: r.u8() };
    case P.TRIBE_DISCORD:
      return { op, url: r.string(P.MAX_TEXT_BYTES) };
    case P.TRIBE_LOG:
      return { op, watch: r.bool() };
    case P.TRIBE_ALLY_PROPOSE:
      return { op, entity: r.varint() - 1, alliance: r.varint(), name: r.string(P.MAX_TEXT_BYTES) };
    case P.TRIBE_ALLY_ACCEPT:
    case P.TRIBE_ALLY_DECLINE:
    case P.TRIBE_ALLY_LEAVE:
      return { op, id: r.varint() };
    case P.TRIBE_ACCEPT:
    case P.TRIBE_DECLINE:
    case P.TRIBE_LEAVE:
    case P.TRIBE_DISCORD_TEST:
      return { op };
    default:
      return null;
  }
}

export function tribePanelCommand(host: Host, c: Client, r: BitReader): number {
  const action = readAction(r);
  if (!action || r.overflow) return P.RESULT_INVALID;
  let reply: TribeReply;
  try {
    reply = tribeAction(host, c, action);
  } catch {
    reply = [P.RESULT_DENIED, TRIBE_UNWRITTEN];
  }
  const [code, text] = reply;
  if (text) host.game.sendText(c, P.TEXT_NOTICE, text);
  return code;
}
