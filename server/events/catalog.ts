// The event table: everything the server tells a module, and everything a module may refuse or change. One row is one
// event. The bus, the reference page and the tests are derived from these rows, as the settings are from theirs (D87).
// A "wired" event is raised in code today. A "stub" has its place in the code and is not raised yet. A "planned" one
// waits for a feature.

import { FEATURES, type Feature } from "../../shared/features.ts";

export interface EventRow {
  /** "tribe.join". The part before the dot is its group. */
  readonly name: string;
  /** "before": raised before the thing happens, and a handler may refuse it or change what `changes` lists. "after": told once it has. */
  readonly phase: "before" | "after";
  readonly fields: readonly string[];
  /** Fields of a "before" event a handler may write. */
  readonly changes: readonly string[];
  /** What a plugin for ARK's unofficial server API hooks for the same purpose, or "" if it has nothing like it. */
  readonly ark: string;
  /** The file it is, or will be, raised in. */
  readonly at: string;
  readonly status: "wired" | "stub" | "planned";
  readonly waits: Feature | "";
  /** Raised often enough that its site must cost nothing when nobody listens. */
  readonly hot: boolean;
  readonly doc: string;
}

const rows: EventRow[] = [];

type Standing = "wired" | "stub" | Feature;

/** `fields` is a list of names, with `!` after each a "before" handler may change. */
function ev(name: string, phase: EventRow["phase"], fields: string, ark: string, at: string, standing: Standing, doc: string, hot = false): void {
  const all = fields === "" ? [] : fields.split(" ");
  rows.push({
    name,
    phase,
    fields: all.map((f) => f.replace("!", "")),
    changes: all.filter((f) => f.endsWith("!")).map((f) => f.slice(0, -1)),
    ark,
    at,
    status: standing === "wired" || standing === "stub" ? standing : "planned",
    waits: standing === "wired" || standing === "stub" ? "" : standing,
    hot,
    doc,
  });
}

ev("server.start", "after", "tick map fresh", "the game mode's init and begin play", "server/host.ts", "wired", "The world is loaded and the first tick is about to run.");
ev("server.tick", "after", "tick", "a per-frame tick callback", "server/host.ts", "wired", "A tick has run.", true);
ev("server.second", "after", "tick", "a once-a-second timer callback", "server/host.ts", "wired", "A second of game time has passed.");
ev("server.save", "after", "tick folder", "SaveWorld", "server/host.ts", "wired", "An autosave mark: a backup has been asked for.");
ev("server.saveFailed", "after", "code since", "", "server/host.ts", "wired", "A commit failed. The world runs on and it will be tried again.");
ev("server.saved", "after", "tick", "", "server/host.ts", "wired", "Commits succeed again after failing.");
ev("server.stop", "after", "why", "the engine's exit, the crash report", "server/host.ts", "wired", "The server is stopping. The last commit follows.");
ev("server.settings", "after", "names source", "", "server/host.ts", "wired", "Settings changed while running, from the console, the live file or the admin's settings page.");
ev("server.broadcast", "after", "text", "the admin broadcast", "server/commands/core.ts", "ops", "An admin spoke to everyone.");
ev("command", "before", "byPid name line source", "console commands and RCON packets", "server/console.ts", "wired", "A console command is about to run.");
ev("command.ran", "after", "byPid name line source", "", "server/console.ts", "wired", "A console command ran. This is the audit trail. A turn of the Creative screen's sundial is told once, as the `settime` it ended on.");

ev("session.login", "before", "name address isNew", "the pre-login, ban and exclusive-join checks", "server/sessions.ts", "wired", "Someone is asking to join. No body exists yet.");
ev("session.join", "after", "pid name isNew", "the new-player handler", "server/host.ts", "wired", "A session has a survivor.");
ev("session.presence", "after", "pid connected", "", "server/host.ts", "wired", "A survivor's connection came or went. Its body may linger.");
ev("session.leave", "after", "pid why", "logout and kick", "server/host.ts", "wired", "A session ended.");
ev("session.create", "before", "name", "the create-character request", "server/own.ts", "wired", "A survivor is about to be made.");
ev("session.relook", "before", "pid byPid cause", "the change-appearance request", "server/people/look.ts", "wired", "A survivor's look is about to change once made: `cause` is \"cut\", \"dye\" or \"remake\". `byPid` is the survivor who does it, 0 for a remake.");
ev("session.spawn", "after", "pid first why", "the first spawn, and taking a body", "server/host.ts", "wired", "A survivor's body entered the world.");
ev("session.respawn", "before", "pid bed wait!", "the respawn-at-point request", "server/beds.ts", "wired", "A dead survivor is about to come back.");
ev("session.admin", "after", "pid", "the admin-detected notice", "server/creative.ts", "wired", "A session was given the admin role: by `enablecheats`, or as it entered while CreativeForAll was on.");
ev("zone.enter", "after", "pid zone", "an actor overlap beginning", "server/host.ts", "limits", "A body entered a zone.");
ev("zone.leave", "after", "pid zone", "an actor overlap ending", "server/host.ts", "limits", "A body left a zone.");

ev("chat.say", "before", "pid channel text!", "the chat send, and the chat callback", "server/chat.ts", "wired", "A survivor is about to say something.");
ev("chat.said", "after", "pid channel text heard", "the per-recipient delivery, as a count", "server/chat.ts", "wired", "Something was said, and how many heard it.");
ev("name.set", "before", "what text!", "name filters", "server/sessions.ts", "wired", "A survivor, a tribe, a creature or a bed is about to be named.");

ev("damage", "before", "target victim kind team byPid byTeam item type zone scale!", "three take-damage hooks and the tribe-war question", "server/combat.ts", "wired", "A blow is about to land on a body or a structure. A scale of 0 stops it.", true);
ev("damaged", "after", "target victim kind team byPid byTeam item type zone taken blocked killed left", "", "server/combat.ts", "wired", "A blow landed.", true);
ev("death", "after", "victim cause killer rider credit team item far", "the player's and the creature's death", "server/host.ts", "wired", "A body died. `credit` is the survivor to reward: the killer, or the rider of the killer.");
ev("death.cache", "before", "pid keep!", "the death inventory", "server/death.ts", "wired", "What the dead carried is about to be left in a cache.");
ev("body.out", "after", "pid out", "", "server/host.ts", "wired", "A body was knocked out, or woke.");
ev("projectile.hit", "after", "byPid ammo target", "the projectile's impact", "server/projectiles.ts", "wired", "Something loosed or thrown struck.");

ev("xp.gain", "before", "pid source amount!", "the add-experience call", "server/progression.ts", "wired", "A body is about to gain experience.");
ev("level.up", "after", "pid from to", "the level-up call", "server/progression.ts", "wired", "A body gained a level.");
ev("stat.spend", "before", "pid stat", "the level-up request", "server/progression.ts", "wired", "A point is about to be put into a stat.");
ev("engram.learn", "before", "pid engram", "the engram-points request", "server/progression.ts", "wired", "An engram is about to be learned.");

ev("creature.spawn", "before", "kind why x z level! colours!", "the creature's begin play", "server/creatures.ts", "wired", "A creature is about to enter the world at (x, z): `why` is wild for the world's own and admin for one an admin asked for.");
ev("tame.allow", "before", "pid kind level byPid team how", "the allow-taming question, and tame limits", "server/taming.ts", "wired", "A creature is about to become somebody's.");
ev("tame.done", "after", "pid kind level byPid team how te", "the tame call", "server/taming.ts", "wired", "A creature became somebody's.");
ev("creature.order", "before", "pid byPid order", "", "server/taming.ts", "wired", "A tame is about to be told to follow, stay or change stance.");
ev("ride.mount", "before", "pid mount", "the can-ride question", "server/riding.ts", "wired", "A survivor is about to mount.");
ev("ride.dismount", "after", "pid mount", "", "server/riding.ts", "wired", "A survivor got off.");
ev("breed.mate", "before", "mother father", "the allowed-to-mate question", "server/breeding.ts", "wired", "Two tames are about to mate.");
ev("breed.egg", "after", "mother father pid", "", "server/breeding.ts", "wired", "An egg was laid, or a pregnancy began.");
ev("breed.hatch", "after", "pid kind", "the baby's creation", "server/breeding.ts", "wired", "A young one was born.");
ev("breed.grown", "after", "pid", "", "server/breeding.ts", "wired", "A young one is grown.");
ev("imprint", "after", "pid byPid quality", "the imprint call", "server/imprint.ts", "wired", "A young one was cared for: `quality` is its imprinting after, 0 to 1.");
ev("creature.unclaim", "after", "pid team", "claim and unclaim", "server/taming.ts", "decay", "A tame stopped being anybody's.");
ev("carry.allow", "before", "pid byPid", "the can-carry question", "server/riding.ts", "flyers", "A creature is about to pick a body up.");

ev("build.place", "before", "byPid team kind x y z yaw target", "the is-allowed-to-build question", "server/build.ts", "wired", "A piece is about to be set down.");
ev("build.placed", "after", "byPid ref kind", "the placed-structure call and its overrides", "server/build.ts", "wired", "A piece was set down.");
ev("structure.act", "before", "byPid ref action", "demolish, pick-up and access", "server/build.ts", "wired", "A piece is about to be picked up, demolished, repaired, locked or opened.");
ev("structure.gone", "after", "ref kind team cause byPid", "the structure's death, and auto-demolish", "server/build.ts", "wired", "A piece is gone: destroyed, fallen, picked up, demolished or decayed.");
ev("structure.owner", "after", "from to n", "the change of team", "server/tribes.ts", "wired", "Structures changed owner.");

ev("item.gain", "before", "pid item why n!", "the allow-add question and the item-added notice", "server/items.ts", "wired", "A stack is about to be made: harvested, crafted, given by an admin. One handed out by a loadout is asked with the reason \"loadout\".", true);
ev("item.move", "before", "byPid from to item n", "the remote-inventory questions", "server/own.ts", "wired", "A stack is about to move between two inventories.");
ev("item.use", "before", "byPid item", "the allow-use question and the use request", "server/own.ts", "wired", "An item is about to be eaten, drunk or used.");
ev("item.drop", "before", "byPid item n", "the drop request", "server/own.ts", "wired", "A stack is about to be dropped.");
ev("container.open", "before", "byPid pid", "inventory access", "server/game.ts", "wired", "A box, a body or a creature's bag is about to be opened.");
ev("supply.call", "before", "x z tier! class! ringed! source circuit site", "the supply crate's spawn", "server/supply.ts", "wired", "A supply drop is about to be called at a place, by a circuit of the drop book, the console, the admin page or a module. `tier` and `class` are the book's keys. `ringed` is 1, 0, or -1 for the book's chance to decide.");
ev("supply.landed", "after", "id pid x y z tier class ringed stacks source", "", "server/supply.ts", "wired", "A supply drop's capsule has landed, holding `stacks` stacks. `pid` is the capsule's record. Each stack was asked of `item.gain` with the reason \"supply\".");
ev("supply.opened", "after", "id pid byPid tier class first", "the supply crate's inventory access", "server/supply.ts", "wired", "A survivor opened a supply drop's capsule. `first` is 1 for the first to open it.");
ev("supply.gone", "after", "id tier class why landed opened", "the supply crate's destruction", "server/supply.ts", "wired", "A supply drop is over. `why` is \"emptied\", \"expired\", \"cancelled\", \"removed\", or \"empty\" for one that had nothing to hold and never landed.");
ev("loot.roll", "before", "source kind pid byPid level tier! chance!", "the death inventory's and a loot crate's roll", "server/loot.ts", "wired", "A source of the drop book is about to be rolled for a thing that may hold its loot: `kind` is \"body\", `pid` the thing's record, `byPid` who opened it or 0, `level` a body's. `tier` is the book's key of the tier it rolls at and `chance` what the source's own chance is multiplied by. Refused, the source gives this thing nothing.");
ev("loot.found", "after", "source kind pid byPid tier stacks", "", "server/loot.ts", "wired", "A source put `stacks` stacks in a thing. Each stack was asked of `item.gain` with the reason \"loot\".");
ev("mapevent.call", "before", "kind schedule source", "", "server/mapevent/events.ts", "wired", "A map event of a kind is about to be called, by a schedule of the event book, the console, the events page or a module (`source`). Refused, it is not.");
ev("mapevent.called", "after", "id kind schedule source seed notice", "", "server/mapevent/events.ts", "wired", "A map event was called. It comes in `notice` seconds. The same `seed` makes the same event.");
ev("mapevent.started", "after", "id kind schedule source", "", "server/mapevent/events.ts", "wired", "A map event came: its craft are in the sky and its crates are on the ground.");
ev("mapevent.ended", "after", "id kind why", "", "server/mapevent/events.ts", "wired", "A map event is over. `why` is what its kind said (\"left\", \"looted\"), or \"expired\", \"cancelled\", or that its kind is not loaded.");
ev("mapevent.damage", "before", "id kind part byPid type amount scale!", "", "server/mapevent/events.ts", "wired", "A craft of a map event is about to take a blow: `amount` before its shield, of damage `type` (\"bullet\", \"explosive\"). A handler may set `scale`, which the blow is multiplied by. Refused, it takes nothing.", true);
ev("mapevent.craftDown", "after", "id kind part byPid x y z", "", "server/mapevent/events.ts", "wired", "A craft of a map event was brought down where it was, by `byPid`, or 0 for none. Its fall is worked out at once.");
ev("mapevent.craftRest", "after", "id kind part x y z", "", "server/mapevent/events.ts", "wired", "A downed craft of a map event came to rest: where its underside lies.");
ev("mapevent.crate", "after", "id kind part pid x y z stacks", "", "server/mapevent/events.ts", "wired", "A map event's crate was set down holding `stacks` stacks. Each stack was asked of `item.gain` with the reason \"mapevent\".");
ev("mapevent.crateEmptied", "after", "id kind part pid", "", "server/mapevent/events.ts", "wired", "Everything was taken from a map event's crate, and the crate is gone.");
ev("craft.start", "before", "pid item count!", "the can-craft question and the craft request", "server/progression.ts", "wired", "A crafting job is about to be queued.");
ev("craft.done", "after", "pid item n", "the finish-crafting call", "server/progression.ts", "wired", "Something was made.");
ev("harvest", "after", "pid node item n", "the harvested call", "server/harvest.ts", "wired", "A node gave something.");

ev("tribe.create", "before", "pid name!", "the new-tribe call", "server/tribes.ts", "wired", "A tribe is about to be founded.");
ev("tribe.created", "after", "pid team name", "", "server/tribes.ts", "wired", "A tribe was founded.");
ev("tribe.invite", "before", "byPid pid", "", "server/tribes.ts", "wired", "A survivor is about to be invited.");
ev("tribe.join", "before", "pid team", "the add-to-tribe call", "server/tribes.ts", "wired", "A survivor is about to join a tribe.");
ev("tribe.joined", "after", "pid team", "", "server/tribes.ts", "wired", "A survivor joined a tribe.");
ev("tribe.leave", "after", "team pid why heir disbanded", "leaving, removal and the passing of ownership", "server/tribes.ts", "wired", "A survivor left a tribe or was put out of it.");
ev("tribe.renamed", "after", "team name", "the rename request", "server/tribes.ts", "wired", "A tribe has a new name.");
ev("tribe.log", "after", "team text source", "the tribe log", "server/tribes.ts", "wired", "The tribe log gained a line. A change copied from another world sets `source` to `cluster`. A webhook refusal sets it to `discord`. Other lines omit it.");
ev("teleport.charge", "before", "from to byPid team count charge module", "", "server/teleport.ts", "wired", "A teleport is about to begin charging from pad `from` to pad `to` (device ids), started by `byPid`, with `count` bodies on the pad and `charge` ticks to go. Refused, it does not begin.");
ev("teleport.go", "after", "id from to byPid went stayed names", "", "server/teleport.ts", "wired", "A teleport moved `went` bodies. `stayed` units were left behind, named with why in `names`.");
ev("teleport.cancel", "after", "id from to byPid why text", "", "server/teleport.ts", "wired", "A teleport stopped before it moved anyone: `why` is \"asked\", \"pad\" (a pad gone), \"left\" (its starter left the pad, died or was knocked out), \"hurt\" or \"blocked\" (no room at the far pad).");
ev("mount.kill", "after", "mount kind team victim victimKind victimTeam", "the turret's kill", "server/mounts.ts", "wired", "A turret killed a body. `mount` is its device's id.");
ev("mount.empty", "after", "mount kind team", "", "server/mounts.ts", "wired", "A turret ran out of ammunition with a target in its sight.");
ev("mount.destroyed", "after", "mount kind team byPid", "the turret's death", "server/mounts.ts", "wired", "A turret was destroyed. `byPid` is who did it, 0 for nobody known.");
ev("uplink.view", "before", "pid device team x z helmet names! wakes! most! notice!", "", "server/coverage.ts", "stub", "A survivor is about to look from the sky through uplink `device` (its id), centred on (x, z), from a Tek helmet where `helmet`, else from a desk. A handler may say whether strangers seen show their names, whether the eye wakes the animals under it, how many far eyes the server holds at most, and whether a tribe is told when one sits over its base.");
ev("uplink.search", "before", "pid device team x z results! cooldown! enemies!", "", "server/coverage.ts", "stub", "A survivor is about to search for creatures through uplink `device`, near (x, z). A handler may set how many results come back, the seconds the dish then waits, and whether another tribe's tames are found.");
ev("uplink.ion", "before", "pid device team x z cooldown! warning! radius! damage! warnReach! range! charges! structureDamage! shieldDamage! namesCaller! admin!", "", "server/coverage.ts", "wired", "The dish checks whether a survivor may use its cannon. When the survivor fires, (x, z) is the target. The grant sets the wait, warning, range, cost, blast and whether the warning and death note name the caller's tribe.");
ev("tribe.rank", "after", "team pid rank", "promote and demote", "server/tribes.ts", "tribes", "A member's rank changed.");
ev("tribe.war", "after", "team other", "the tribe-war call", "server/tribes.ts", "tribes", "Two tribes are at war, or no longer.");
ev("tribe.alliance", "after", "team other", "the alliance question", "server/tribes.ts", "tribes", "Two tribes are allied, or no longer.");

ev("transfer.out", "before", "op pid what", "the upload of a character, a creature or items", "server/cluster/cluster.ts", "wired", "Something is about to leave for another server: `op` is what it is (\"survivor\"), `what` its name. Nothing has moved yet.");
ev("transfer.in", "before", "op what", "the download of a creature, the arrival of a player", "server/cluster/cluster.ts", "wired", "Something is about to arrive from another server. Refused, it stays sealed for the server it left.");
ev("transfer.done", "after", "op what", "", "server/cluster/cluster.ts", "wired", "Something arrived from another server and is here.");
ev("cluster.message", "after", "from topic body", "cross-server chat", "server/host.ts", "transfers", "Another server of the cluster said something.");
ev("perm.changed", "after", "account group", "the permissions plugin's callbacks", "server/host.ts", "wired", "What an account may do changed: `account` is a survivor's ID or a tribe's team number, empty for a change to a group alone.");
ev("ban.changed", "after", "account banned", "ban and unban", "server/host.ts", "ops", "An account was banned or let back.");
ev("points.changed", "after", "account delta reason balance", "the shop's add-points call", "server/shop/points.ts", "wired", "A survivor's points changed: `account` is its ID, `delta` what the wallet and bank gained together (less than 0 for a loss), `reason` why, such as \"time played\", \"trade\" or \"death\", and `balance` the wallet and bank after.");
ev("limit.hit", "after", "pid team what", "structure and tame limit plugins", "server/host.ts", "limits", "Something was refused because a limit was reached.");
ev("protect.changed", "after", "team on", "offline raid protection", "server/host.ts", "offline", "A tribe's protection came on or went off.");

ev("module.loaded", "after", "name", "", "server/events/modules.ts", "wired", "A module finished its setup.");
ev("module.failed", "after", "name event", "", "server/events/bus.ts", "wired", "A handler threw eight times running and was switched off.");

export const EVENTS: readonly EventRow[] = rows;
const BY_NAME = new Map(EVENTS.map((r, i) => [r.name, i]));

/** The index of an event in `EVENTS`, or -1. */
export function eventIndex(name: string): number {
  return BY_NAME.get(name) ?? -1;
}

/** What is wrong with the table itself. Empty when it is sound. */
export function eventFaults(): string[] {
  const out: string[] = [];
  if (BY_NAME.size !== EVENTS.length) out.push("an event name is used twice");
  for (const r of EVENTS) {
    if (!/^[a-z]+(\.[a-zA-Z]+)?$/.test(r.name)) out.push(`${r.name}: an event is named "group.what"`);
    if (r.status === "planned" && !(r.waits in FEATURES)) out.push(`${r.name}: a planned event names the feature it waits for`);
    if (r.status !== "planned" && r.waits !== "") out.push(`${r.name}: only a planned event waits for a feature`);
    if (r.phase === "after" && r.changes.length > 0) out.push(`${r.name}: nothing may be changed after the fact`);
    if (new Set(r.fields).size !== r.fields.length) out.push(`${r.name}: a field is listed twice`);
    if (r.doc === "") out.push(`${r.name}: an event says what it is`);
  }
  return out;
}
