// Tribe owners offer and answer alliances through the cluster's shared register.

import { MAX_TRIBE_NAME, RESULT_DENIED, RESULT_OK } from "../../shared/net/protocol.ts";
import type { ConsoleCommand } from "../console.ts";
import type { EntityRecord } from "../records.ts";
import type { TribeReply } from "../tribe-panel.ts";
import type { Host } from "../host.ts";
import { idText } from "../survivor-ids.ts";
import type { TribeRow, TribeStore } from "../tribe-store.ts";
import { cleanTribeName } from "../tribes.ts";

const USAGE = "[propose <tribe> [in <alliance>] [as <name>] | accept <tribe> | decline <tribe> | leave <alliance>]";
const usage = `usage: alliance ${USAGE}`;

function tribeNamed(store: TribeStore, name: string): TribeRow | string {
  if (/^#\d+$/.test(name)) return store.row(Number(name.slice(1))) ?? `No tribe has the number ${name}.`;
  const rows = store.named(name);
  if (rows.length > 1) return `Several tribes are named ${name}. Use ${rows.map(r => "#" + r.team).join(" or ")}.`;
  return rows[0] ?? `No tribe is named ${name}.`;
}

function allianceNamed(store: TribeStore, team: number, name: string) {
  const groups = store.alliances.of(team);
  if (/^#\d+$/.test(name)) return groups.find(g => g.id === Number(name.slice(1))) ?? `Your tribe is in no alliance numbered ${name}.`;
  const exact = groups.filter(g => g.name === name);
  const matches = exact.length ? exact : groups.filter(g => g.name.toLowerCase() === name.toLowerCase());
  if (matches.length > 1) return `Several alliances are named ${name}. Use ${matches.map(g => "#" + g.id).join(" or ")}.`;
  return matches[0] ?? `Your tribe is in no alliance named ${name}.`;
}

function list(store: TribeStore, team: number): string {
  const lines = store.alliances.of(team).map(g => `Alliance ${g.name} (#${g.id}).`);
  if (!lines.length) lines.push("Your tribe is in no alliance.");
  for (const offer of store.alliances.offers(team)) {
    const incoming = offer.to_team === team;
    const other = incoming ? `from ${offer.from_name} (#${offer.from_team})` : `to ${offer.to_name} (#${offer.to_team})`;
    lines.push(`Offer ${other} to ${offer.alliance ? "join" : "form"} ${offer.name}.`);
  }
  return lines.join("\n");
}

function propose(host: Host, store: TribeStore, team: number, by: string, words: string[]): TribeReply {
  const marker = words.findIndex((word, i) => i > 0 && /^(in|as)$/i.test(word));
  const target = tribeNamed(store, words.slice(0, marker < 0 ? undefined : marker).join(" "));
  if (typeof target === "string") return [RESULT_DENIED, target];
  const clause = words[marker]?.toLowerCase();
  const rest = clause ? words.slice(marker + 1).join(" ") : "";
  if (clause && !rest.trim()) return [RESULT_DENIED, usage];
  const from = store.row(team);
  if (!from) return [RESULT_DENIED, "Your tribe has ended."];
  let group = 0;
  let name = from.name;
  if (clause === "in") {
    if (words.slice(marker + 2).some(w => w.toLowerCase() === "as")) return [RESULT_DENIED, 'Use "as" only when naming a new alliance.'];
    const match = allianceNamed(store, team, rest);
    if (typeof match === "string") return [RESULT_DENIED, match];
    group = match.id;
    name = match.name;
  } else if (clause === "as") {
    name = cleanTribeName(rest);
    if (!name) return [RESULT_DENIED, `An alliance name must be 1 to ${MAX_TRIBE_NAME} characters.`];
  }
  const why = store.alliances.offer(team, target.team, by, group, clause === "as" ? name : "");
  if (why) return [RESULT_DENIED, why];
  const action = group ? "join" : "form";
  const owner = host.survivorById(target.owner_id);
  if (owner) host.tribes.onNotice?.(owner.pid, `${from.name} invites your tribe to ${action} ${name}. Type "alliance accept #${team}" or "alliance decline #${team}".`);
  host.tribes.panel.refresh(team);
  host.tribes.panel.refresh(target.team);
  return [RESULT_OK, `You invited ${target.name} to ${action} ${name}.`];
}

export function allianceAction(host: Host, rec: EntityRecord | null | undefined, verb: string, words: string[]): TribeReply {
  if (!rec || !host.tribes.of(rec)) return [RESULT_DENIED, "You are not in a tribe."];
  const store = host.tribes.book!;
  const team = rec.team;
  const by = idText(rec);
  const action = verb.toLowerCase();
  const name = words.join(" ");
  if (action === "") return [RESULT_OK, list(store, team)];
  if (!name.trim()) return [RESULT_DENIED, usage];
  if ((action === "propose" || action === "accept") && host.rules.on("PreventTribeAlliances")) return [RESULT_DENIED, "This world has closed alliance offers and accepts."];
  if (action === "propose") return propose(host, store, team, by, words);
  let result;
  if (action === "leave") {
    const group = allianceNamed(store, team, name);
    if (typeof group === "string") return [RESULT_DENIED, group];
    result = store.alliances.leave(team, group.id, by);
  } else {
    if (action !== "accept" && action !== "decline") return [RESULT_DENIED, usage];
    const from = tribeNamed(store, name);
    if (typeof from === "string") return [RESULT_DENIED, from];
    if (action === "decline") {
      const why = store.alliances.decline(team, from.team, by);
      if (why) return [RESULT_DENIED, why];
      host.tribes.panel.refresh(team);
      host.tribes.panel.refresh(from.team);
      return [RESULT_OK, `You declined the offer from ${from.name}.`];
    }
    result = store.alliances.accept(team, from.team, by, host.rules.num("MaxAlliancesPerTribe"), host.rules.num("MaxTribesPerAlliance"));
  }
  if (typeof result === "string") return [RESULT_DENIED, result];
  host.tribeBook.poll();
  host.tribes.writeAllianceLogs(result);
  host.tribes.panel.refresh();
  return [RESULT_OK, result.map(line => line.text).join("\n")];
}

export const allianceCommand: ConsoleCommand = {
  name: "alliance",
  usage: USAGE,
  examples: ['alliance propose Herons as "River Watch"', 'alliance propose Owls in "River Watch"', "alliance accept Herons"],
  help: "List your tribe's alliances and offers. Tribe owners can offer, accept, decline or leave an alliance.",
  admin: false,
  run({ host, client }, [verb = "", ...words]) {
    const rec = client && host.records.byPid.get(client.pid);
    return allianceAction(host, rec, verb, words)[1];
  },
};
