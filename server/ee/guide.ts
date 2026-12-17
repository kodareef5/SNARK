import { projectOf } from "../../shared/autopilot/projects.ts";
import { detail, ordered, programme } from "./programme.ts";
import { collection } from "./catalogue.ts";
import { TAMEABLE } from "./collect.ts";
import { atlas } from "./atlas.ts";
import { localPlaces } from "./settlement.ts";
// Private orders and a summary of real work. Nothing here is broadcast as speech.
import { TICK_RATE } from "../../shared/coords.ts";
import { fitBytes } from "../../shared/net/codec.ts";
import { EE_LABEL_BYTES, EE_VIEWS, type EeGuide } from "../../shared/net/ee.ts";
import type { Client } from "../game.ts";
import type { Led } from "../led.ts";
import type { EntityRecord } from "../records.ts";
import type { ServerWorld } from "../world.ts";
import type { EeState } from "./ee.ts";
import { goals } from "./goals.ts";
import { identifier, memory, point, whole } from "./memory.ts";

export interface Preference {
  map: number;
  view: EeGuide["view"];
  visitors?: "leave" | "pass";
  keep: string[];
  avoid: { x: number; z: number; radius: number }[];
  explore?: { x: number; z: number };
  settle?: { x: number; z: number };
}

export const preferences = memory<Preference>("preferences", 8192, 12, p => !!p && whole(p.map) && EE_VIEWS.includes(p.view)
  && (p.visitors === undefined || p.visitors === "leave" || p.visitors === "pass")
  && Array.isArray(p.keep) && p.keep.length <= 24 && p.keep.every(identifier)
  && Array.isArray(p.avoid) && p.avoid.length <= 16 && p.avoid.every(a => point(a) && a.radius === 80)
  && (!p.explore || point(p.explore)) && (!p.settle || point(p.settle)));

export function preference(me: EntityRecord, map: number): Preference {
  return preferences.list(me).find(p => p.map === map) ?? { map, view: "all", keep: [], avoid: [] };
}

export function order(me: EntityRecord, map: number, name: string, at: { x: number; z: number }, item?: string): boolean {
  const [, value] = name.split(" "), p = { ...preference(me, map) };
  if (/^view (all|map|off)$/.test(name)) p.view = value as Preference["view"];
  else if (name === "visitors leave" || name === "visitors pass") p.visitors = name === "visitors pass" ? "pass" : "leave";
  else if (name === "avoid here") p.avoid = [{ ...at, radius: 80 }, ...p.avoid.filter(a => Math.hypot(a.x - at.x, a.z - at.z) > 20)];
  else if (name === "allow here") p.avoid = p.avoid.filter(a => Math.hypot(a.x - at.x, a.z - at.z) > a.radius);
  else if (name === "explore here") p.explore = at;
  else if (name === "settle here") p.settle = at;
  else if (name === "cancel survey") { delete p.explore; delete p.settle; }
  else if (name.startsWith("protect ") && item) p.keep = [...new Set([...p.keep, item])];
  else if (name.startsWith("release ") && item) p.keep = p.keep.filter(k => k !== item);
  else if (/^(first|pause|normal) [a-z0-9:_-]+$/.test(name)) {
    const list = goals.list(me);
    if (!list.some(g => g.map === map && g.key === value)) return false;
    return goals.replace(me, list.map(g => {
      if (g.map !== map) return g;
      if (g.key === value) return { ...g, priority: name.startsWith("first") ? "first" : name.startsWith("pause") ? "paused" : undefined };
      if (name.startsWith("first") && g.priority === "first") return { ...g, priority: undefined };
      return g;
    }));
  } else return false;
  return preferences.replace(me, [p, ...preferences.list(me).filter(r => r.map !== map)]);
}

const short = (s: string) => fitBytes(s, EE_LABEL_BYTES);
const previous = new WeakMap<EeState, { key: unknown; current: string; since: number; history: string[] }>();

export function guide(w: ServerWorld, led: Led, me: EntityRecord, c: Client, st: EeState): EeGuide {
  const title = (id: string) => {
    const def = w.reg.defs[w.reg.index.get(id) ?? 0];
    return short(def && "label" in def && def.label || id.split(":").at(-1)!.replace(/^piece_/, "").replaceAll("_", " "));
  };
  const a = st.queue[0], { view } = preference(me, w.mapHash);
  const all = goals.list(me).filter(g => g.map === w.mapHash);
  const list = all.filter(g => !g.completed || g.priority);
  const open = list.filter(g => !g.completed && g.priority !== "paused");
  const item = a?.intent?.item ?? (a?.auto === "clams" ? "core:silica_pearls" : a?.item);
  const project = open.find(g => g.key === a?.intent?.project) ?? open.find(g => g.key === a?.auto || g.item === item)
    ?? open.find(g => g.missing.some(([k]) => k === item))
    ?? open.find(g => g.priority === "first") ?? open.find(g => g.horizon === "now");
  const prev = previous.get(st), key = a ?? (st.leading ? st.job : null);
  const route = view === "off" ? undefined : led.route(c);
  const now = a?.label || st.doing || st.stage || "Waiting for an order";
  if (!prev || prev.key !== key) {
    const current = short(now);
    const history = prev ? [prev.current, ...prev.history].filter((s, i, all) => s && s !== current && all.indexOf(s) === i) : [];
    previous.set(st, { key, current: a || st.leading ? current : "", since: w.tick, history: history.slice(0, 3) });
  }
  const { history, since } = previous.get(st)!;
  const places = localPlaces(me,w);
  const site = places.find(s => s.id === (a?.task?.field ?? a?.task?.link))?.ground ?? st.site ?? (st.home || st.anchored ? { x: st.homeX, z: st.homeZ } : undefined);
  const needName = (k: string) => k === "core:chitin" ? "chitin or keratin" : title(k);
  const missing = project?.missing.slice(0, 2).map(([k, n]) => n + " " + needName(k)).join(", ");
  const why = a?.auto && st.decision || (a && !a.auto ? "You requested this order" : missing ? "The workshop needs " + missing : st.note || st.stage || now);
  const progress = a?.amount ? Math.min(a.amount, a.task?.made ?? a.done ?? 0) + " / " + a.amount : missing ? "Need " + missing : st.stage || "";
  const nextNeed = project?.missing.find(([k]) => k !== item);
  const prep = a?.intent?.via === "core:round_shotgun";
  const next = st.queue[1]?.label || (prep ? "Gather chitin or keratin for paste" : nextNeed ? "Find " + nextNeed[1] + " " + title(nextNeed[0])
    : missing ? "Bring supplies home" : st.active ? "Check supplies at home" : "");
  const label = (g: typeof list[number]) => {
    if (g.key === "upgrade") return title(g.item);
    const stage = detail(me, w.mapHash, g.key)?.stage ?? g.key;
    return short(programme[stage]?.[0] ?? projectOf(stage)?.title ?? title(g.item));
  };
  const visible = ordered(project?.key, list).slice(0, 6);
  const details = visible.map((g, index) => {
    const row = detail(me, w.mapHash, g.key), need = g.missing[0];
    const blocker = g.priority === "paused" ? "Paused by you" : row?.blocker ? "Unlock or supply " + title(row.blocker) :
      need ? need[1] + " " + needName(need[0]) : row?.stage === "funding" ? "A productive second site" : g.blocked ? "Waiting for access or supplies" : "";
    const supplies = row?.supplies.slice(0, 3).map(({ item, ...s }) => ({ ...s, name: needName(item) })) ?? [];
    const milestone = need ? "Gather " + needName(need[0]) : supplies.some(s => s.incoming > 0) ? "Collect the next batch" :
      row?.stage === "funding" ? "Confirm a profitable route" : g.key === "camp" ? "Finish the field workshop" : g.key === "link" ? "Power both ends" :
      row?.stage === "keep" ? "Finish stairs and landing deck" : "Make or place " + title(g.item);
    return { index, blocker: short(blocker), milestone: short(milestone), supplies,
      benefit: programme[row?.stage ?? g.key]?.[1] ?? "Complete the next production order",
      ...(row?.where && view !== "off" && { site: row.where }) };
  });
  const recent = all.filter(g => g.completed && g.verified).sort((a, b) => b.completed! - a.completed!).map(label);
  for (const job of [...st.site?.works ?? []].reverse()) {
    if (job.done && !job.left) recent.push(programme[job.key]?.[0] ?? projectOf(job.key)?.title ?? job.key);
  }
  const plan = { now: short(prep ? "Preparing expedition supplies" : now),
    waiting: project ? details.find(d => visible[d.index] === project)?.blocker ?? "" : "",
    minutes: Math.min(1440, Math.max(0, Math.ceil(a?.intent?.minutes ?? 0))),
    recent: [...new Set(recent)].slice(0, 3).map(short), details };
  return { view, route, plan, collection: collection(w, me, st.site, [...TAMEABLE.keys()]), ...(site && view !== "off" && { site: { x: site.x, z: site.z } }),
    atlas: view === "off" ? undefined : atlas.list(me).filter(v => v.map === w.mapHash && v.x < 256 && v.z < 256)
      .slice(0,32).map(v => ({ x:v.x, z:v.z, productive: !!v.attempts?.some(t => t.amount > 0) || !!v.yields.length })),
    camps: view === "off" ? undefined : places.filter(s => s.purpose !== "home").slice(0,6)
      .map(s => ({ x:s.camp?.x ?? s.ground.x, z:s.camp?.z ?? s.ground.z, linked: !!s.link?.pad })),
    project: project && (a?.auto || st.active && !a) ? label(project) : short(now), progress: short(progress === now ? "" : progress), next: short(next), reason: short(why),
    seconds: st.leading ? Math.max(0, Math.floor((w.tick - since) / TICK_RATE)) : 0, history,
    projects: visible.map(g => ({ key: g.key, title: label(g), priority: g.priority ?? "" })) };
}
