// Tribe and mute commands.

import { EMOTES, EMOTE_NUMBER, emoteOf } from "../../shared/anim/emotes.ts";
import { RESULT_BUSY, RESULT_DENIED, RESULT_FAR, RESULT_OK, TRIBE_ACCEPT, TRIBE_DECLINE, TRIBE_DISCORD, TRIBE_DISCORD_TEST, TRIBE_FOUND, TRIBE_INVITE, TRIBE_KICK, TRIBE_LEAVE, TRIBE_RENAME } from "../../shared/net/protocol.ts";
import type { Console, ConsoleCommand } from "../console.ts";
import { EMOTE_JOIN, EMOTE_PLAY, EMOTE_STOP } from "../emote.ts";
import type { Client } from "../game.ts";
import type { Host } from "../host.ts";
import { NAME_UNCLEAR, meant } from "../names.ts";
import { heldTags } from "../permissions/chat-tags.ts";
import type { EntityRecord } from "../records.ts";
import { tribeAction } from "../tribe-panel.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { allianceCommand } from "./alliance.ts";

const needsSurvivor = "this needs a survivor; you have none right now";
/** Lines of a tribe's log that `tribe log` shows, the newest. */
const LOG_SHOWN = 20;

function survivorOf(host: Host, c: Client | null): EntityRecord | null {
  return c ? (host.records.byPid.get(c.pid) ?? null) : null;
}

/** The session a typed name means (server/names.ts), null if none does, or NAME_UNCLEAR. */
export function sessionNamed(host: Host, name: string): Client | null | typeof NAME_UNCLEAR {
  const here = host.game.clients.filter((c): c is Client => !!c?.active && !c.closed);
  const which = meant(here.map((c) => c.name), name);
  return which === NAME_UNCLEAR ? NAME_UNCLEAR : (here[which] ?? null);
}

const MAX_MUTED = 100;

/** `enabletag` and `disabletag`: a survivor shows or hides one of their own chat tags. */
function tagCommand(show: boolean): ConsoleCommand {
  const word = show ? "enabletag" : "disabletag";
  return {
    name: word,
    usage: "[tag]",
    help: show ? "Show one of your chat tags again; with no tag, list yours." : "Hide one of your chat tags from your lines; with no tag, list yours.",
    admin: false,
    run(ctx, args) {
      const c = ctx.client;
      const host = ctx.host;
      const subject = c ? host.subjectOf(c) : null;
      if (!c || !subject) return needsSurvivor;
      const held = heldTags(host.permissions, subject, c.rank);
      const name = args.join(" ");
      if (name === "") {
        if (held.length === 0) return "You have no chat tags.";
        return `Your tags: ${held.map((h) => `${h.tag.name} (${h.shown ? "shown" : "hidden"})`).join(", ")}`;
      }
      const mine = held.find((h) => h.tag.name.toLowerCase() === name.toLowerCase());
      if (!mine) return `You have no tag called ${name}.`;
      if (!show && !mine.tag.canBeDisabled) return `Your tag ${mine.tag.name} cannot be switched off.`;
      const why = host.chooseTag(c, mine.tag.name, show);
      return why || `Your lines ${show ? "show" : "no longer show"} the tag ${mine.tag.name}.`;
    },
  };
}

export function addSocialCommands(con: Console): void {
  const commands: ConsoleCommand[] = [
    {
      name: "tribe",
      usage: "[create <name> | invite <survivor> | accept | decline | leave | kick <member> | name <new name> | log | discord [<webhook URL> | test | off]]",
      examples: ['tribe create "Example Tribe"', "tribe log", "tribe discord test"],
      help: "Show your tribe, or found, join, leave or run one, or read its log. Joining gives the tribe everything you own; leaving takes nothing with you. The owner sends the log to a Discord channel with \"tribe discord <webhook URL>\", tests it with \"tribe discord test\" and stops it with \"tribe discord off\".",
      admin: false,
      run(ctx, args) {
        const host = ctx.host;
        const tribes = host.tribes;
        const rec = survivorOf(host, ctx.client);
        if (!rec || !ctx.client) return needsSurvivor;
        const rest = args.slice(1).join(" ");
        switch ((args[0] ?? "").toLowerCase()) {
          case "": {
            const tribe = tribes.of(rec);
            const invite = tribes.inviteOf(rec);
            const out: string[] = [];
            if (!tribe) out.push('You are in no tribe. "tribe create <name>" founds one.');
            else {
              out.push(`${tribe.name}: ${tribe.members.length} ${tribe.members.length === 1 ? "member" : "members"}`);
              for (const pid of tribe.members) {
                const m = host.records.byPid.get(pid);
                if (m) out.push(`  ${m.name}${pid === tribe.owner ? "  owner" : ""}${host.online(pid) ? "" : "  away"}`);
              }
            }
            if (invite) out.push(`${invite.by} has invited you to join ${invite.tribe.name}: "tribe accept" or "tribe decline".`);
            return out.join("\n");
          }
          case "create":
          case "found":
            return tribeAction(host, ctx.client, { op: TRIBE_FOUND, name: rest })[1];
          case "invite": {
            const to = sessionNamed(host, rest);
            if (to === NAME_UNCLEAR) return `more than one survivor here could be "${rest}"; give the name exactly`;
            if (!to || to.ent < 0 || !host.records.byPid.has(to.pid)) return `nobody called "${rest}" is here`;
            return tribeAction(host, ctx.client, { op: TRIBE_INVITE, entity: to.ent })[1];
          }
          case "accept":
            return tribeAction(host, ctx.client, { op: TRIBE_ACCEPT })[1];
          case "decline":
            return tribeAction(host, ctx.client, { op: TRIBE_DECLINE })[1];
          case "leave":
            return tribeAction(host, ctx.client, { op: TRIBE_LEAVE })[1];
          case "kick":
            return tribeAction(host, ctx.client, { op: TRIBE_KICK, name: rest })[1];
          case "name":
          case "rename":
            return tribeAction(host, ctx.client, { op: TRIBE_RENAME, name: rest })[1];
          case "discord":
            if (rest.toLowerCase() === "test") return tribeAction(host, ctx.client, { op: TRIBE_DISCORD_TEST })[1];
            return tribeAction(host, ctx.client, { op: TRIBE_DISCORD, url: rest.toLowerCase() === "off" ? "" : rest || null })[1];
          case "log": {
            if (!tribes.of(rec)) return "You are in no tribe, so there is no log.";
            const lines = tribes.logOf(rec.team).slice(-LOG_SHOWN);
            const now = host.world.tick;
            return lines.length === 0 ? "The tribe's log is empty." : lines.map((l) => `${Math.floor((now - l.tick) / TICK_RATE / 60)} min ago  ${l.text}`).join("\n");
          }
        }
        return "usage: tribe [create <name> | invite <survivor> | accept | decline | leave | kick <member> | name <new name> | log | discord [<webhook URL> | test | off]]";
      },
    },
    allianceCommand,
    {
      name: "mute",
      usage: "[survivor]",
      help: "Stop hearing a survivor, in writing and aloud; with no name, list who you have muted.",
      admin: false,
      run(ctx, args) {
        const c = ctx.client;
        if (!c) return "this command needs a session";
        const chat = ctx.host.chat;
        const name = args.join(" ");
        if (name === "") {
          const all = chat.mutedBy(c.name);
          return all.length === 0 ? "You have muted nobody." : `Muted: ${all.join(", ")}`;
        }
        // A survivor's name, and a list of bounded length: each entry is kept for as long as the server runs.
        if (!/^[A-Za-z0-9 _-]{1,24}$/.test(name)) return "That is not a survivor's name.";
        // Whoever here the name means is muted by their own name. A name nobody here has is kept as it was typed.
        const here = sessionNamed(ctx.host, name);
        if (here === NAME_UNCLEAR) return `more than one survivor here could be "${name}"; give the name exactly`;
        const who = here ? here.name : name;
        if (who === c.name) return "That is you.";
        if (chat.mutedBy(c.name).length >= MAX_MUTED) return `You have muted ${MAX_MUTED} survivors. Unmute one first.`;
        return chat.mute(c.name, who, true) ? `You will not hear ${name}.` : `${name} is muted already.`;
      },
    },
    {
      name: "unmute",
      usage: "<survivor>",
      help: "Hear a survivor again.",
      admin: false,
      run(ctx, args) {
        const c = ctx.client;
        if (!c) return "this command needs a session";
        const name = args.join(" ");
        const all = ctx.host.chat.mutedBy(c.name);
        const which = meant(all, name);
        if (which === NAME_UNCLEAR) return `more than one survivor you have muted could be "${name}"; give the name exactly`;
        return which >= 0 && ctx.host.chat.mute(c.name, all[which]!, false) ? `You will hear ${name} again.` : `${name} was not muted.`;
      },
    },
    tagCommand(true),
    tagCommand(false),
    {
      name: "emote",
      usage: "<emote> [survivor] | stop | join <survivor>",
      examples: ["emote wave", "emote high_five Ana", "emote join Ana"],
      help: "Play an emote (\"emotes\" lists them). A pair's emote at someone invites them; they answer with it back at you. \"join\" dances in step with someone dancing.",
      admin: false,
      run(ctx, args) {
        const host = ctx.host, c = ctx.client;
        if (!c || c.ent < 0) return needsSurvivor;
        const word = (args[0] ?? "").toLowerCase();
        if (!word) return 'usage: emote <emote> [survivor]; "emotes" lists them';
        if (word === "stop") return (host.emotes.request(c.ent, EMOTE_STOP, 0), "");
        const who = word === "join" ? args.slice(1).join(" ") : args.slice(1).join(" ");
        let target = -1;
        if (who) {
          const to = sessionNamed(host, who);
          if (to === NAME_UNCLEAR) return `more than one survivor here could be "${who}"; give the name exactly`;
          if (!to || to.ent < 0) return `nobody called "${who}" is here`;
          target = to.ent;
        }
        if (word === "join") return host.emotes.request(c.ent, EMOTE_JOIN, 0, target) === RESULT_OK ? "" : `${who} is not dancing near you`;
        const n = EMOTE_NUMBER.get(word);
        if (!n || !emoteOf(n)?.name) return `no emote "${word}"; "emotes" lists them`;
        const result = host.emotes.request(c.ent, EMOTE_PLAY, n, target);
        if (result === RESULT_OK) return emoteOf(n)!.pair && target >= 0 && host.emotes.playingOf(c.ent) !== n ? `You asked ${who}.` : "";
        return result === RESULT_FAR ? "too far away" : result === RESULT_DENIED ? "not now: stand still on the ground, hands free" : result === RESULT_BUSY ? "" : emoteOf(n)!.pair ? `a ${emoteOf(n)!.name.toLowerCase()} needs someone: emote ${word} <survivor>` : "not now";
      },
    },
    {
      name: "emotes",
      usage: "[tag]",
      help: "The emotes, by what they are for, or those with a tag (dance, greeting, fun, scary, rest, pair...).",
      admin: false,
      run(_ctx, args) {
        const tag = (args[0] ?? "").toLowerCase();
        const list = EMOTES.filter((e) => e.name && (!tag || e.tags.includes(tag)));
        if (!list.length) return `no emotes tagged "${tag}"`;
        return list.map((e) => `${e.id}${e.pair ? " <survivor>" : ""}  ${e.tags.join(", ")}`).join("\n");
      },
    },
  ];
  con.add(...commands);
}
