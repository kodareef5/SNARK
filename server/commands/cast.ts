// The `cast` command: Cast's people from inside the game. How many are out and what they cost, a scene played where
// you look (its people walking in from out of sight, or there at once), who a person is and what they are doing, and
// ending or clearing scenes. The admin page's Cast panel does the same through server/admin/cast.ts.

import { TONES, type Scene } from "../../shared/cast/catalogue.ts";
import { POLICE } from "../cast/engine.ts";
import { inHours, spansOf, type Mix } from "../../shared/cast/mixes.ts";
import { parseNumber } from "../../shared/console.ts";
import { LEVELS, levelOf, VIEW_M } from "../cast/density.ts";
import type { CommandContext, ConsoleCommand } from "../console.ts";
import type { Host } from "../host.ts";
import { lookPlace } from "../pins.ts";
import { DISTRUSTED, FEARED, LIKED, WARY } from "../cast/menace.ts";

/** Metres within which `cast` counts people about you (a survivor's view), and within which `cast clear` ends scenes
 * unless told. */
export const NEAR_M = VIEW_M;
const CLEAR_M = 80;
/** Metres a scene is played ahead of you where you look at nothing nearer than `LOOK_M`. */
const AHEAD_M = 20, LOOK_M = 200;
/** People an admin may ask for in one scene or mix. */
const MOST = 400;

const USAGE = "[on | off | here <none|rare|slow|medium|busy|auto> | region <x> <z> <level> | play <scene> [count] [choice=option ...] [now] [at <x> <z>] | crowd <mix> <count> [now] [at <x> <z>] | who | end | clear [metres] | list [word] | mixes | reload | next [word] | again | rate <keep|funny|cut> [note] | ratings [word] | tone [<tone> <on|off>]]";
const HELP = [
  "The city's people. Alone, one line: on or off, how many are out and allowed, the level where you stand, the people it asks in your view and those there and walking, what Cast costs a tick, the share of your updates sent late, and how far the governor holds everything back and why.",
  "on and off turn it on or off.",
  "here sets the level of the 256 m region you stand in: none, rare, slow, medium or busy, or auto to give it back to what its places hold and the hour. region does the same for the region holding x z.",
  "play plays a scene where you look: its people walk in from out of sight, or with now they are there at once. A count sets how many play its biggest role; choice=option holds a choice for all of them (vibe=party). at x z plays it there instead.",
  "crowd plays a mix (mixes names them) where you look: so many people in all, in the mix's scenes.",
  "who tells of the person you look at. end ends that person's scene, or the last one you played. clear ends every scene within metres of you (80).",
  "list names the scenes, or those with a word in them.",
  "reload reads the situations in content/cast/situations again; one with a fault is told and the old ones stay.",
  "next plays a scene nobody has judged yet where you look, its people there at once (situations first; a word narrows it), and again plays the last one again. rate judges the last one played: keep as it is, funny to play it three times as often, or cut to never play it unasked; a note may follow. ratings lists the verdicts.",
  "tone alone lists the kinds of humour and which are off in this world; tone racy off switches one off, so its scenes never play.",
].join(" ");

export function castCommands(): ConsoleCommand[] {
  return [{
    name: "cast",
    usage: USAGE,
    examples: ["cast", "cast here busy", "cast crowd beach_party 80", "cast play beach 60 doing=dance now", "cast who", "cast clear 200"],
    help: HELP,
    admin: true,
    run(ctx, args) {
      const verb = (args[0] ?? "").toLowerCase();
      if (verb === "") return status(ctx);
      if (verb === "on" || verb === "off") return turn(ctx, verb === "on");
      if (verb === "here") return here(ctx, args[1]);
      if (verb === "region") return region(ctx, args.slice(1));
      if (verb === "play") return play(ctx, args.slice(1));
      if (verb === "crowd") return crowd(ctx, args.slice(1));
      if (verb === "mixes") return mixes(ctx.host);
      if (verb === "who") return who(ctx);
      if (verb === "end") return end(ctx);
      if (verb === "clear") return clear(ctx, args[1]);
      if (verb === "list") return list(ctx.host, args[1]);
      if (verb === "reload") return reload(ctx.host);
      if (verb === "next") return next(ctx, args[1]);
      if (verb === "again") return again(ctx);
      if (verb === "rate") return rate(ctx, args.slice(1));
      if (verb === "ratings") return ratings(ctx.host, args[1]);
      if (verb === "tone") return tone(ctx, args[1], args[2]);
      return `cast ${USAGE}`;
    },
  }];
}

/** The last story each survivor played, by name, for `cast end` with nobody looked at; and the last scene, for `rate`. */
const lastPlayed = new WeakMap<Host, Map<string, string>>();
const lastScene = new WeakMap<Host, Map<string, string>>();

function status(ctx: CommandContext): string {
  const ch = ctx.host.cast, cast = ch.cast, c = ctx.client, ents = ctx.host.world.ents;
  const me = c && c.ent >= 0 ? { x: ents.x[c.ent]!, z: ents.z[c.ent]! } : null;
  const live = [...cast.stories.values()].filter((s) => s.phase !== "planned" && s.phase !== "done" && (!me || Math.hypot(s.x - me.x, s.z - me.z) < NEAR_M));
  let here = "";
  if (me) {
    const v = cast.view(me.x, me.z);
    here = ` Here: ${levelWords(v.level, v.kind, v.auto)}, asking ${Math.round(v.asked)} within ${NEAR_M} m of you, ${v.present} there and ${v.walking} walking (${cast.settings.walkersMost} at most).`;
  }
  const late = c ? `; ${Math.round(c.deferredShare * 100)}% of your updates late` : "";
  const g = cast.governor;
  const mine = c ? ch.stage.menace.of(c.name) : 0, known = c && me ? ch.stage.menace.known(c.name, me.x, me.z) : 0;
  const menace = mine >= 0.05 || known >= 0.05 ? ` Your menace ${mine.toFixed(1)}, known here ${known.toFixed(1)}.` : "";
  const standing = Object.entries(c ? (cast.survivors.memory(c.name)?.standing ?? {}) : {}).map(([f, v]) => `${cast.cat.factions?.find((x) => x.id === f)?.name ?? f} ${standingWords(v)}`);
  const sides = standing.length ? `\nYour standing: ${standing.join(", ")}.` : "";
  return `Cast is ${cast.settings.enabled ? "on" : "off"}: ${ch.stage.count} people out of ${cast.settings.maxBodies} at most.${here} ${live.length} scene${live.length === 1 ? "" : "s"} playing ${me ? "near you" : "in all"}; ${ch.ms.toFixed(2)} ms a tick${late}; the governor asks ${Math.round(g.factor * 100)}%: ${g.why}.${menace}${sides}`;
}

/** A side's standing of a player in words: "+2.5, liked". */
export function standingWords(v: number): string {
  return `${v > 0 ? "+" : ""}${v.toFixed(1)}${v >= LIKED ? ", liked" : v <= DISTRUSTED ? ", distrusted" : ""}`;
}

/** A level in words, with the kind of place and whose it is: "busy (a beach, by its places and the hour)". */
export function levelWords(level: number, kind: string, auto: boolean): string {
  const place = kind ? `${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind}` : "nothing much";
  return `${LEVELS[level]} (${place}, ${auto ? "by its places and the hour" : "set by an admin"})`;
}

/** Sets a region's level, or gives it back to its places: what it is now, in words. */
function setLevel(ctx: CommandContext, x: number, z: number, word: string | undefined): string {
  const cast = ctx.host.cast.cast, w = (word ?? "").toLowerCase();
  const level = levelOf(w);
  if (level === null && w !== "auto") return `a level is one of ${LEVELS.join(", ")}, or auto`;
  const r = cast.spots.regionAt(x, z);
  if (level === null) cast.density.set.delete(r);
  else cast.density.set.set(r, level);
  ctx.host.cast.saved.dirty = true;
  const lv = cast.density.level(r, cast.world.hour()), c = cast.spots.centre(r);
  return `the region about ${Math.round(c.x)}, ${Math.round(c.z)} is ${levelWords(lv.level, lv.kind, lv.auto)}: ${cast.settings.levelHeads[lv.level]} people in a view there, before activity`;
}

function here(ctx: CommandContext, word: string | undefined): string {
  const c = ctx.client;
  if (!c || c.ent < 0) return "this needs a body; you have none right now (cast region <x> <z> <level> sets one by place)";
  return setLevel(ctx, ctx.host.world.ents.x[c.ent]!, ctx.host.world.ents.z[c.ent]!, word);
}

function region(ctx: CommandContext, args: string[]): string {
  const x = parseNumber(args[0] ?? ""), z = parseNumber(args[1] ?? ""), w = ctx.host.cast.cast.world;
  if (!(x >= 0 && z >= 0 && x < w.sizeX && z < w.sizeZ)) return `cast region <x> <z> <level>, at a place on the map (x 0 to ${w.sizeX}, z 0 to ${w.sizeZ})`;
  return setLevel(ctx, x, z, args[2]);
}

/** Where a scene or mix is played: `at x z` at the end of its words, else where the survivor looks; or why not. */
function placeOf(ctx: CommandContext, args: string[]): { at: { x: number; z: number }; rest: string[] } | string {
  const k = args.findIndex((a) => a.toLowerCase() === "at");
  if (k >= 0) {
    const x = parseNumber(args[k + 1] ?? ""), z = parseNumber(args[k + 2] ?? ""), w = ctx.host.cast.cast.world;
    if (!(x >= 0 && z >= 0 && x < w.sizeX && z < w.sizeZ) || args.length > k + 3) return "at wants a place on the map, x then z, last";
    return { at: { x, z }, rest: args.slice(0, k) };
  }
  const c = ctx.client, ents = ctx.host.world.ents, at = { x: 0, z: 0 };
  if (!c || c.ent < 0) return "this needs a body, or at <x> <z>";
  if (!lookPlace(ctx.host.world, c.ent, LOOK_M, at)) {
    const a = (c.heldYaw / 65536) * 2 * Math.PI;
    at.x = ents.x[c.ent]! + Math.sin(a) * AHEAD_M;
    at.z = ents.z[c.ent]! + Math.cos(a) * AHEAD_M;
  }
  return { at, rest: args };
}

/** The one mix a word names, as sceneNamed names a scene. */
function mixNamed(mixes: readonly Mix[], word: string): Mix | string {
  const w = word.toLowerCase();
  const exact = mixes.find((m) => m.id === w || m.id.slice(m.id.indexOf(":") + 1) === w || m.name.toLowerCase() === w.replace(/_/g, " "));
  if (exact) return exact;
  const some = mixes.filter((m) => m.id.includes(w) || m.name.toLowerCase().includes(w));
  if (some.length === 1) return some[0]!;
  return some.length ? `"${word}" could be ${some.map((m) => m.id).join(" or ")}; say which` : `no mix "${word}": cast mixes names them`;
}

function crowd(ctx: CommandContext, args: string[]): string {
  const host = ctx.host, cast = host.cast.cast;
  if (!args[0] || !args[1]) return "cast crowd <mix> <count> [now] [at <x> <z>]";
  const mix = mixNamed(cast.cat.mixes ?? [], args[0]);
  if (typeof mix === "string") return mix;
  if (!cast.settings.enabled) return "Cast is off: cast on first";
  const placed = placeOf(ctx, args.slice(1));
  if (typeof placed === "string") return placed;
  const n = parseNumber(placed.rest[0] ?? "");
  if (!Number.isInteger(n) || n < 1 || n > MOST) return `"${placed.rest[0]}" is not a count from 1 to ${MOST}`;
  const now = placed.rest.slice(1).some((a) => a.toLowerCase() === "now");
  const stories = cast.playMix(mix.id, placed.at, n, now);
  if (!stories.length) return `${mix.name} has nothing Cast can play here now`;
  host.cast.saved.dirty = true;
  const people = stories.reduce((a, s) => a + s.parts.length, 0);
  const waits = stories.filter((s) => s.phase === "planned").length;
  const names = [...new Set(stories.map((s) => cast.scenes.get(s.scene)?.name ?? s.scene))].join(", ");
  return `${mix.name}: ${people} people ${now ? "there now" : "walking in"} in ${stories.length} scene${stories.length === 1 ? "" : "s"} (${names})${waits ? `; ${waits} wait for room (CastMaxBodies)` : ""}`;
}

function mixes(host: Host): string {
  const cast = host.cast.cast, hour = cast.world.hour();
  return (cast.cat.mixes ?? []).map((m) => {
    const hours = m.hours ? spansOf(m.hours).map(([a, b]) => `${a} to ${b}`).join(" and ") : "all day";
    return `${m.id.slice(m.id.indexOf(":") + 1)}: ${m.name}, for ${m.for.join(", ")}, ${hours}${inHours(m.hours, hour) ? " (now)" : ""}; ${m.scenes.map((e) => e.scene.slice(e.scene.indexOf(":") + 1)).join(", ")}`;
  }).join("\n");
}

function turn(ctx: CommandContext, on: boolean): string {
  const why = ctx.host.setSetting("CastEnabled", on ? "true" : "false");
  if (why !== "") return why;
  ctx.host.cast.retune();
  return on ? "Cast is on: people come and go about every survivor." : "Cast is off: its people walk off where nobody sees.";
}

/** The one scene a word names: its id, its id without the pack, its name, or a part of either that only it has. */
export function sceneNamed(scenes: Iterable<Scene>, word: string): Scene | string {
  const all = [...scenes], w = word.toLowerCase();
  const exact = all.find((s) => s.id === w || s.id.slice(s.id.indexOf(":") + 1) === w || s.name.toLowerCase() === w);
  if (exact) return exact;
  const some = all.filter((s) => s.id.includes(w) || s.name.toLowerCase().includes(w));
  if (some.length === 1) return some[0]!;
  return some.length ? `"${word}" could be ${some.map((s) => s.id).join(" or ")}; say which` : `no scene "${word}": cast list names them`;
}

function play(ctx: CommandContext, args: string[]): string {
  const c = ctx.client, host = ctx.host, cast = host.cast.cast;
  if (!args[0]) return "cast play <scene> [count] [choice=option ...] [now] [at <x> <z>]";
  const sc = sceneNamed(cast.scenes.values(), args[0]);
  if (typeof sc === "string") return sc;
  if (!sc.needs.every((n) => cast.can.has(n))) return `${sc.name} needs what Cast cannot do yet (${sc.needs.filter((n) => !cast.can.has(n)).join(", ")})`;
  if (sc.placeholder) return `${sc.name} is a placeholder still: ${sc.about}`;
  if (!cast.settings.enabled) return "Cast is off: cast on first";
  const placed = placeOf(ctx, args.slice(1));
  if (typeof placed === "string") return placed;
  const at = placed.at;
  let count: number | undefined, now = false;
  const choices: Record<string, string> = {};
  for (const a of placed.rest) {
    const eq = a.indexOf("=");
    if (a.toLowerCase() === "now") now = true;
    else if (eq > 0) {
      const name = a.slice(0, eq), option = a.slice(eq + 1), opts = sc.choices?.[name];
      if (!opts) return `${sc.name} has no choice ${name}${sc.choices ? ` (it has ${Object.keys(sc.choices).join(", ")})` : ""}`;
      if (!opts.includes(option)) return `${name} is one of ${opts.join(", ")}`;
      choices[name] = option;
    } else {
      const n = parseNumber(a);
      if (!Number.isInteger(n) || n < 1 || n > MOST) return `"${a}" is not a count from 1 to ${MOST}, a choice=option, or now`;
      count = n;
    }
  }
  const ents = host.world.ents;
  const story = cast.play(sc.id, at, { count, choices, now });
  if (!story) return `Turrets cover the available places for ${sc.name} here.`;
  host.cast.saved.dirty = true;
  let mine = lastPlayed.get(host);
  if (!mine) lastPlayed.set(host, (mine = new Map()));
  if (c) mine.set(c.name, story.id);
  if (c) (lastScene.get(host) ?? lastScene.set(host, new Map()).get(host)!).set(c.name, sc.id);
  if (story.phase === "planned") return `${sc.name} waits for room: Cast is at its ${cast.settings.maxBodies} people (setting CastMaxBodies)`;
  const held = Object.entries(story.choices).map(([k, v]) => `${k}=${v}`).join(" ");
  const where = c && c.ent >= 0 ? `${Math.round(Math.hypot(at.x - ents.x[c.ent]!, at.z - ents.z[c.ent]!))} m away` : `at ${Math.round(at.x)}, ${Math.round(at.z)}`;
  return `${sc.name}: ${story.parts.length} people ${now ? "there now" : "walking in"}, ${where}${held ? ` (${held})` : ""}; story ${story.id}`;
}

/** The person you look at as Cast knows them, or why there is none. */
function lookedAt(ctx: CommandContext): NonNullable<ReturnType<Host["cast"]["stage"]["doing"]>> | string {
  const c = ctx.client, host = ctx.host;
  if (!c || c.ent < 0) return "this needs a body; you have none right now";
  const hit = host.containers.target(c, 60);
  if (hit < 0) return "you are looking at nobody";
  return host.cast.stage.doing(host.world.ents.pid[hit]!) ?? "that is none of Cast's people";
}

function who(ctx: CommandContext): string {
  const d = lookedAt(ctx);
  if (typeof d === "string") return d;
  const cast = ctx.host.cast.cast, ch = d.c;
  const kind = cast.people.archetype(ch.archetype)?.name ?? ch.archetype;
  const traits = Object.entries(ch.traits).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(", ");
  const sc = d.story ? cast.scenes.get(d.story.scene) : undefined;
  const choices = Object.entries(d.choices).map(([k, v]) => `${k}=${v}`).join(" ");
  const lines = [`${ch.name}, ${kind.toLowerCase()}${ch.tier === "featured" ? ", featured" : ""} (${traits})`];
  lines.push(sc ? `in ${sc.name} (${d.story!.id}) as ${d.role}, ${d.step}${choices ? `; ${choices}` : ""}` : d.step);
  if (ch.want) lines.push(`wants ${ch.want}; struggles with ${ch.struggle}; hopes for ${ch.hope}`);
  const me = ctx.client ? ch.relations[ctx.client.name] : undefined;
  const feeling = me && (me.stance > 0.2 ? "likes you" : me.stance < -0.2 ? "dislikes you" : "no feeling either way");
  lines.push(me ? `knows you: met ${me.met} time${me.met === 1 ? "" : "s"}, ${feeling}${me.notes.length ? `; ${me.notes.at(-1)}` : ""}` : "has not met you");
  const known = ctx.client ? ctx.host.cast.stage.knownTo(d.pid, ctx.client.name) : 0;
  if (known >= 0.1) lines.push(`has heard you are a menace (${known.toFixed(1)}${known >= FEARED ? ", feared" : known >= WARY ? ", wary of you" : ""})`);
  const side = ctx.client ? ctx.host.cast.stage.sideOf(d.pid, ctx.client.name) : null;
  if (side) lines.push(`one of ${side.name}, whose standing of you is ${standingWords(side.standing)}`);
  return lines.join("\n");
}

function end(ctx: CommandContext): string {
  const host = ctx.host, cast = host.cast.cast;
  const d = lookedAt(ctx);
  const id = typeof d !== "string" ? d.story?.id : ctx.client ? lastPlayed.get(host)?.get(ctx.client.name) : undefined;
  const s = id ? cast.stories.get(id) : undefined;
  if (!s || s.phase === "done") return typeof d === "string" ? `${d}, and no scene you played is still going` : "that person is in no scene now";
  cast.finish(s, host.world.tick, true);
  host.cast.saved.dirty = true;
  return `ended ${cast.scenes.get(s.scene)?.name ?? s.scene} (${s.id}): its people walk off`;
}

function clear(ctx: CommandContext, word: string | undefined): string {
  const c = ctx.client, host = ctx.host, cast = host.cast.cast;
  if (!c || c.ent < 0) return "this needs a body; you have none right now";
  const r = word === undefined ? CLEAR_M : parseNumber(word);
  if (!(r > 0)) return "cast clear [metres]";
  const x = host.world.ents.x[c.ent]!, z = host.world.ents.z[c.ent]!;
  let n = 0;
  for (const s of [...cast.stories.values()]) {
    if (s.phase === "planned" || s.phase === "done" || Math.hypot(s.x - x, s.z - z) > r) continue;
    cast.finish(s, host.world.tick, true);
    n++;
  }
  if (n) host.cast.saved.dirty = true;
  return n ? `ended ${n} scene${n === 1 ? "" : "s"} within ${r} m: their people walk off` : `no scene is playing within ${r} m`;
}

function reload(host: Host): string {
  const faults = host.cast.reload();
  const n = host.cast.situations.length;
  const kept = `${n} situation${n === 1 ? "" : "s"}`;
  if (faults.length) return [`the situations library has ${faults.length} fault${faults.length === 1 ? "" : "s"}; the ${kept} loaded before stay`, ...faults].join("\n");
  host.cast.saved.dirty = true;
  return `${kept} loaded`;
}

function list(host: Host, word: string | undefined): string {
  const cast = host.cast.cast, w = word?.toLowerCase();
  const rows = [...cast.scenes.values()].filter((s) => !w || s.id.includes(w) || s.name.toLowerCase().includes(w) || s.tags.some((t) => t === w));
  if (!rows.length) return `no scene has "${word}" in it`;
  return rows.map((s) => {
    const lo = s.roles.reduce((a, r) => a + r.count[0], 0), hi = s.roles.reduce((a, r) => a + r.count[1], 0);
    const off = !s.needs.every((k) => cast.can.has(k)) ? ", cannot play yet" : s.weight <= 0 ? ", only when asked" : "";
    const choices = s.choices ? `, ${Object.entries(s.choices).map(([k, v]) => `${k} ${v.join("/")}`).join(", ")}` : "";
    return `${s.id.slice(s.id.indexOf(":") + 1)}: ${s.name}, ${lo === hi ? lo : `${lo} to ${hi}`} people${choices}${off}`;
  }).join("\n");
}

/** Scenes an admin may audition: playable now, and not yet judged; situations (those with beats) first. */
export function unjudged(host: Host, word?: string): Scene[] {
  const cast = host.cast.cast, w = word?.toLowerCase();
  return [...cast.scenes.values()]
    .filter((s) => !cast.ratings[s.id] && !s.placeholder && s.id !== POLICE && s.needs.every((n) => cast.can.has(n)))
    .filter((s) => !w || s.id.includes(w) || s.name.toLowerCase().includes(w) || s.tags.some((t) => t === w) || !!s.tone?.some((t) => t === w))
    .sort((a, b) => Number(!!b.beats) - Number(!!a.beats) || a.id.localeCompare(b.id));
}

function next(ctx: CommandContext, word: string | undefined): string {
  const left = unjudged(ctx.host, word);
  if (!left.length) return word ? `every scene with "${word}" in it is judged` : "every scene Cast can play is judged";
  const said = play(ctx, [left[0]!.id, "now"]);
  return `${said}\n${left.length - 1} more to judge${word ? ` with "${word}"` : ""}. cast rate keep, funny or cut`;
}

function again(ctx: CommandContext): string {
  const id = ctx.client ? lastScene.get(ctx.host)?.get(ctx.client.name) : undefined;
  if (!id) return "you have played no scene yet: cast next or cast play";
  return play(ctx, [id, "now"]);
}

function rate(ctx: CommandContext, args: string[]): string {
  const c = ctx.client, cast = ctx.host.cast.cast;
  const verdict = (args[0] ?? "").toLowerCase();
  if (verdict !== "keep" && verdict !== "funny" && verdict !== "cut") return "cast rate <keep|funny|cut> [note]";
  const id = c ? lastScene.get(ctx.host)?.get(c.name) : undefined;
  const sc = id ? cast.scenes.get(id) : undefined;
  if (!c || !sc) return "you have played no scene to judge: cast next first";
  const note = args.slice(1).join(" ").trim();
  cast.ratings[sc.id] = { verdict, by: c.name, t: Date.now(), ...(note ? { note } : {}) };
  ctx.host.cast.saved.dirty = true;
  const effect = verdict === "cut" ? "it never plays unasked now" : verdict === "funny" ? "it plays three times as often now" : "it plays as written";
  return `${sc.name} judged ${verdict}: ${effect}. ${unjudged(ctx.host).length} left to judge`;
}

function ratings(host: Host, word: string | undefined): string {
  const cast = host.cast.cast, w = word?.toLowerCase();
  const rows = Object.entries(cast.ratings).filter(([id, r]) => !w || id.includes(w) || r.verdict === w).sort((a, b) => a[0].localeCompare(b[0]));
  if (!rows.length) return w ? `no verdict with "${word}"` : "nothing judged yet: cast next plays one to judge";
  return rows.map(([id, r]) => `${id}: ${r.verdict}${r.note ? ` (${r.note})` : ""}, by ${r.by}`).join("\n");
}

function tone(ctx: CommandContext, which: string | undefined, onOff: string | undefined): string {
  const cast = ctx.host.cast.cast, off = new Set(cast.settings.tonesOff);
  if (!which) return `tones: ${TONES.map((t) => `${t} ${off.has(t) ? "off" : "on"}`).join(", ")}`;
  const t = which.toLowerCase();
  if (!(TONES as readonly string[]).includes(t)) return `a tone is one of ${TONES.join(", ")}`;
  const o = (onOff ?? "").toLowerCase();
  if (o !== "on" && o !== "off") return `cast tone ${t} <on|off>`;
  if (o === "off") off.add(t);
  else off.delete(t);
  const why = ctx.host.setSetting("CastTonesOff", [...off].join(","));
  if (why !== "") return why;
  ctx.host.cast.retune();
  const n = [...cast.scenes.values()].filter((s) => s.tone?.includes(t as (typeof TONES)[number])).length;
  return `${t} is ${o} in this world: ${n} scene${n === 1 ? "" : "s"} ${o === "off" ? "will not play" : "may play again"}`;
}
