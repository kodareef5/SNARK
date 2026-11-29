// The admin page's Cast panel (client/admin/cast.ts): what Cast is doing, as JSON, and what an admin may do to it.
//
//   GET  /admin/cast.json   its settings, counts, cost (worst tick, think time, regions read), each survivor's crowd,
//                           regions, stories, featured people, who plays a named person, the last decisions, the scenes
//   POST /admin/cast        {"op":"set","name":"CastActivity","value":"1.5"}   a Cast setting, live, until a restart
//                           {"op":"spawn","scene":"cast:flash_mob"}           a scene now, near the first survivor online
//                           {"op":"retire","story":"s12"}                     a story ends; its people walk off unseen
//                           {"op":"look","look":"cast:office","population":3,"outfit":null}
//                                                           a look's people drawn from admin population 3, in its own clothes
//                           {"op":"role","scene":"cast:food_cart","role":"vendor","person":7}
//                                                           named person 7 plays the role when free; null lets it go
//                           {"op":"feature","character":"c12"}               a person is featured: it keeps the body it has
//                           {"op":"console","line":"cast region 900 640 busy"}
//                                                           a cast console line, as the game's console runs it; said back

import type { Host } from "../host.ts";
import { PAGE_ACTOR, type Actor } from "../acts.ts";
import { rowOf } from "../settings/catalog.ts";
import { CAST_CATALOGUE } from "../../content/cast/index.ts";
import { REGION_SIZE } from "../cast/spots.ts";

/** Letters a console line from the page may have at most. */
const LINE_MOST = 200;

/** A `cast` console line from the page, run as the admin who sent it, as the game's console runs it: what it said, or
 * why it was not run. */
export function castLine(host: Host, line: unknown, by: Actor = PAGE_ACTOR): { why: string; said: string } {
  if (typeof line !== "string" || line.length > LINE_MOST || /[\r\n]/.test(line) || !/^cast(\s|$)/.test(line.trim())) return { why: "only a cast line, on one line", said: "" };
  return { why: "", said: host.console.exec({ host, client: null, actor: by }, line.trim()) };
}

/** Stories and people the panel lists at most, the newest and the most recently met first. */
const MOST_STORIES = 300, MOST_PEOPLE = 120;
/** Letters of a setting's value that its act keeps at the most. */
const VALUE_SHOWN = 80;

export function castState(host: Host, now: number): string {
  const ch = host.cast, cast = ch.cast, w = cast.world;
  const tick = host.world.tick;
  const stories = [...cast.stories.values()].sort((a, b) => b.made - a.made).slice(0, MOST_STORIES).map((s) => ({
    id: s.id, scene: cast.scenes.get(s.scene)?.name ?? s.scene, sceneId: s.scene, phase: s.phase, x: Math.round(s.x), z: Math.round(s.z), people: s.parts.length,
    choices: s.choices, slots: s.slots, engaged: s.engaged, importance: s.importance, age: Math.round((tick - s.made) / w.rate), history: s.history.slice(-3),
  }));
  const people = [...cast.people.byId.values()].filter((c) => c.tier === "featured").sort((a, b) => b.touched - a.touched).slice(0, MOST_PEOPLE).map((c) => ({
    id: c.id, name: c.name, person: c.person ?? null, kind: cast.people.archetype(c.archetype)?.name ?? c.archetype, want: c.want, struggle: c.struggle, hope: c.hope, dead: !!c.dead,
    story: c.story ?? null, traits: c.traits, facts: c.facts.slice(-4).map((f) => f.text), knows: Object.fromEntries(Object.entries(c.relations).map(([n, r]) => [n, { stance: r.stance, met: r.met, notes: r.notes.slice(-2) }])),
  }));
  // Everyone playing a named person, so the people page can feature one.
  const named = [...cast.people.byId.values()].filter((c) => c.person !== undefined).sort((a, b) => b.touched - a.touched).slice(0, MOST_PEOPLE).map((c) => ({
    id: c.id, name: c.name, person: c.person!, featured: c.tier === "featured", dead: !!c.dead, story: c.story ?? null,
  }));
  const regions = [...cast.regions.byIndex.entries()].map(([i, r]) => ({ ...cast.spots.centre(i), heat: Math.round(r.heat * 100) / 100, players: r.players, pace: r.pace }));
  // Who an admin chose: each look's population and outfit, each role a named person plays, and what the store offers.
  const view = host.people.held(), latest = <T,>(m: ReadonlyMap<number, { body: T }>) => [...m].map(([id, r]) => ({ id, body: r.body }));
  const looks = CAST_CATALOGUE.looks.map((l) => ({ id: l.id, population: l.population ?? null, note: l.note ?? "", chosen: cast.casting.looks[l.id] ?? {} }));
  const roles = cast.cat.scenes.flatMap((s) => s.roles.map((r) => ({ key: `${s.id}/${r.role}`, scene: s.name, role: r.role, person: cast.casting.roles[`${s.id}/${r.role}`] ?? r.person ?? null })));
  const store = {
    populations: latest(view.records.population).filter((p) => !view.retiredOf.population.has(p.id)).map((p) => ({ id: p.id, label: p.body.label })),
    outfits: latest(view.records.outfit).filter((o) => !view.retiredOf.outfit.has(o.id)).map((o) => ({ id: o.id, name: o.body.name })),
    people: latest(view.records.person).filter((p) => !view.retiredOf.person.has(p.id)).map((p) => ({ id: p.id, name: p.body.name })),
  };
  // Each survivor's view: Cast's people within NEAR_M, those of them walking, the share of its updates sent late, and
  // the level where it stands with the people that asks.
  const survivors = [];
  for (const c of host.game.clients) {
    if (!c?.active || c.closed || c.ent < 0) continue;
    const x = host.world.ents.x[c.ent]!, z = host.world.ents.z[c.ent]!, v = cast.view(x, z);
    survivors.push({
      name: c.name, near: v.present, walking: v.walking, late: Math.round(c.deferredShare * 1000) / 1000,
      level: v.level, auto: v.auto, kind: v.kind, asked: Math.round(v.asked), coming: v.coming,
    });
  }
  // Every region whose places have been read, with its level; an admin's levels where none has been read yet too.
  const hour = w.hour(), cols = cast.spots.cols;
  const levels = [...new Set([...cast.spots.regionsRead(),...cast.density.set.keys()])].sort((a, b) => a - b).map((i) => {
    const lv = cast.density.level(i, hour);
    return { i, col: i % cols, row: Math.floor(i / cols), level: lv.level, auto: lv.auto, kind: lv.kind };
  });
  const g = cast.governor;
  const density = {
    heads: cast.settings.levelHeads, walkersMost: cast.settings.walkersMost, hour: Math.round(hour * 10) / 10, region: REGION_SIZE, cols, rows: cast.spots.rows, levels,
    governor: { factor: Math.round(g.factor * 1000) / 1000, why: g.why, ms: Math.round(g.ms * 1000) / 1000, worst: Math.round(g.worst * 1000) / 1000, late: Math.round(g.late * 1000) / 1000, budgetMs: cast.settings.tickBudgetMs, lateBudget: cast.settings.lateBudget },
  };
  // What Cast's own work cost lately: its worst tick in the last 10 s, the engine's time over the last 5 s and its longest
  // tick, regions read (all, and those read between ticks), and the think's jobs and region reads still waiting.
  const ms3 = (v: number) => Math.round(v * 1000) / 1000;
  const cost = {
    worst: ms3(ch.cost.worst), think: ms3(ch.cost.think), thinkTick: ms3(ch.cost.thinkTick), regions: cast.spots.reads, regionMs: ms3(cast.spots.readMs), idleReads: ch.cost.idleReads,
    jobs: cast.backlog.jobs, wanted: cast.backlog.regions,
  };
  return JSON.stringify({
    enabled: cast.settings.enabled, settings: cast.settings, size: { x: w.sizeX, z: w.sizeZ }, ms: Math.round(ch.ms * 1000) / 1000, cost, survivors, density,
    mixes: (cast.cat.mixes ?? []).map((m) => ({ id: m.id, name: m.name })),
    counts: { ...cast.counts, ...ch.stage.counts, bodies: ch.stage.count, people: cast.people.byId.size, stories: cast.stories.size },
    planner: { ...ch.planner.counts, ...ch.gate.counts, hour: ch.gate.thisHour(now), model: ch.gate.ask ? cast.settings.model : "" },
    players: w.players().map((p) => ({ name: p.name, x: Math.round(p.x), z: Math.round(p.z) })),
    regions, stories, people, named, looks, roles, store,
    decisions: ch.log.kept.slice(-25).reverse().map((d) => ({ t: d.t, point: d.point, policy: d.policy, why: d.why, choice: d.choice })),
    scenes: cast.cat.scenes.map((s) => ({ id: s.id, name: s.name, weight: s.weight, placeholder: !!s.placeholder, needs: s.needs, ok: s.needs.every((n) => cast.can.has(n)) })),
  });
}

/** Carries out an admin's action, and writes an act as `by` for what it changed; "" when done, else why not. */
export function castAct(host: Host, body: unknown, by: Actor = PAGE_ACTOR): string {
  const ch = host.cast, cast = ch.cast;
  const b = (body ?? {}) as { op?: unknown; name?: unknown; value?: unknown; scene?: unknown; story?: unknown; look?: unknown; population?: unknown; outfit?: unknown; role?: unknown; person?: unknown; character?: unknown };
  if (b.op === "set") {
    // A setting is named in any case, so its key is known by the row, not by the spelling.
    const row = typeof b.name === "string" ? rowOf(b.name) : undefined;
    if (!row || !row.name.startsWith("Cast") || row.secret) return "only Cast's settings, and never its key";
    const words = String(b.value ?? "");
    const why = host.setSetting(row.name, words);
    const shown = words.replace(/\s+/g, " ").trim();
    if (why === "") host.acts.write(by, `setting ${row.name} ${shown.length > VALUE_SHOWN ? `${shown.slice(0, VALUE_SHOWN)}…` : shown}`);
    return why;
  }
  if (b.op === "retire") {
    const s = typeof b.story === "string" ? cast.stories.get(b.story) : undefined;
    if (!s) return "no such story";
    if (s.phase === "done") return "";
    cast.finish(s, host.world.tick, true);
    ch.saved.dirty = true;
    host.acts.write(by, `retired Cast's story ${s.id} (${cast.scenes.get(s.scene)?.name ?? s.scene})`);
    return "";
  }
  if (b.op === "look") {
    const look = CAST_CATALOGUE.looks.find((l) => l.id === b.look);
    if (!look) return "no such look";
    const records = host.people.held().records, was = cast.casting.looks[look.id] ?? {}, now = { ...was };
    for (const [field, kind] of [["population", "population"], ["outfit", "outfit"]] as const) {
      const v = b[field];
      if (v === undefined) continue;
      if (v === null) delete now[field];
      else if (typeof v === "number" && records[kind].has(v)) now[field] = v;
      else return `there is no ${kind} ${String(v)} in the people store`;
    }
    if (now.population === undefined && now.outfit === undefined) delete cast.casting.looks[look.id];
    else cast.casting.looks[look.id] = now;
    ch.saved.dirty = true;
    const what = [now.population !== undefined ? `population ${now.population}` : "its own population", now.outfit !== undefined ? `outfit ${now.outfit}` : "its own clothes"].join(" and ");
    host.acts.write(by, `set Cast's look ${look.id} to ${what}`);
    return "";
  }
  if (b.op === "role") {
    const sc = typeof b.scene === "string" ? cast.scenes.get(b.scene) : undefined;
    const role = sc?.roles.find((r) => r.role === b.role);
    if (!sc || !role) return "no such scene and role";
    const key = `${sc.id}/${role.role}`;
    if (b.person === null) {
      delete cast.casting.roles[key];
      host.acts.write(by, `let go of who plays ${key} in Cast`);
    } else {
      if (typeof b.person !== "number" || !host.people.held().records.person.has(b.person)) return `there is no person ${String(b.person)} in the people store`;
      cast.casting.roles[key] = b.person;
      host.acts.write(by, `set Cast's ${key} to be played by person ${b.person} (${cast.personName(b.person) ?? "?"})`);
    }
    ch.saved.dirty = true;
    return "";
  }
  if (b.op === "feature") {
    const c = typeof b.character === "string" ? cast.people.byId.get(b.character) : undefined;
    if (!c) return "no such person";
    if (c.tier === "featured") return "";
    cast.people.promote(c, host.world.tick);
    ch.saved.dirty = true;
    host.acts.write(by, `featured Cast's ${c.name} (${c.id})`);
    return "";
  }
  if (b.op === "spawn") {
    const sc = typeof b.scene === "string" ? cast.scenes.get(b.scene) : undefined;
    if (!sc) return "no such scene";
    if (!sc.needs.every((n) => cast.can.has(n))) return `${sc.name} needs what Cast cannot do yet (${sc.needs.filter((n) => !cast.can.has(n)).join(", ")})`;
    const p = cast.world.players()[0];
    if (!p) return "nobody is online to play it for";
    // Any spot of its kind in sight of the survivor, else a place a little way off it.
    const region = cast.spots.regionAt(p.x, p.z);
    let at = { x: p.x + 40, z: p.z + 40 };
    for (const i of cast.spots.tagged(region, sc.place.tags)) {
      const s = cast.spots.all[i]!, d = Math.hypot(s.x - p.x, s.z - p.z);
      if (d > 30 && d < 160 && !cast.exposed(sc, s)) at = { x: s.x, z: s.z };
    }
    const story = cast.play(sc.id, at, { why: "asked for on the admin page" });
    if (!story) return "Turrets cover the available places for this scene.";
    ch.saved.dirty = true;
    // A story with no room yet stays planned, and may start later.
    const waits = story.phase === "planned";
    host.acts.write(by, `${waits ? "planned" : "started"} Cast's scene ${sc.name} near ${p.name} (story ${story.id})${waits ? ", to start when there is room" : ""}`);
    return waits ? "no room for its people now (the body caps)" : "";
  }
  return "unknown op";
}
