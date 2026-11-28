// The admin's Cast page, its parts that are not the page's wiring (client/admin/cast.ts): what cast.json holds, the knobs,
// the readout in plain words, the map of levels over the ground, the console lines the page sends, and the page's tables
// and people, made from it as HTML strings and canvas strokes.

import { toPixel, toWorld } from "../drops/place.ts";
import { counted, esc } from "./format.ts";

export const LEVELS = ["none", "rare", "slow", "medium", "busy"] as const;

/** A survivor's view: the people there and walking, the share of its updates sent late, the level where it stands and
 * the people that asks, and those still on their way. */
export interface CastView {
  name: string;
  near: number;
  walking: number;
  late: number;
  level: number;
  auto: boolean;
  kind: string;
  asked: number;
  coming: number;
}

/** Each region's level as the page draws it, and the governor. */
export interface CastDensity {
  heads: number[];
  walkersMost: number;
  hour: number;
  /** Metres a region is on a side, and the regions across and down the map. */
  region: number;
  cols: number;
  rows: number;
  levels: { i: number; col: number; row: number; level: number; auto: boolean; kind: string }[];
  governor: { factor: number; why: string; ms: number; late: number; budgetMs: number; lateBudget: number };
}

export interface CastJson {
  enabled: boolean;
  settings: Record<string, number | string | boolean | number[]>;
  size: { x: number; z: number };
  counts: Record<string, number>;
  /** Cast's own ms a tick, and each survivor's view. */
  ms: number;
  survivors: CastView[];
  density: CastDensity;
  mixes: { id: string; name: string }[];
  planner: { calls: number; failed: number; refused: number; cost: number; tokens: number; applied: number; dropped: number; hour: { calls: number; tokens: number }; model: string };
  players: { name: string; x: number; z: number }[];
  regions: { x: number; z: number; heat: number; players: number; pace: string }[];
  stories: { id: string; scene: string; phase: string; x: number; z: number; people: number; choices: Record<string, string>; slots: Record<string, string>; engaged: string[]; age: number }[];
  people: { id: string; name: string; person: number | null; kind: string; want?: string; struggle?: string; hope?: string; dead: boolean; story: string | null; facts: string[]; knows: Record<string, { stance: number; met: number }> }[];
  decisions: { t: number; point: string; policy: string; why: string; choice: string }[];
  scenes: { id: string; name: string; weight: number; placeholder: boolean; ok: boolean }[];
  /** Each look's population and an admin's choice over it, each role a named person plays, and what the people store offers. */
  looks: { id: string; population: string | number | null; note: string; chosen: { population?: number; outfit?: number } }[];
  roles: { key: string; scene: string; role: string; person: number | null }[];
  store: { populations: { id: number; label: string }[]; outfits: { id: number; name: string }[]; people: { id: number; name: string }[] };
}

/** The knobs: setting, label, range, step, and the field of cast.json's settings it shows. */
export const CAST_KNOBS: [string, string, number, number, number, string][] = [
  ["CastActivity", "How lively: 1 is what each level says", 0, 3, 0.1, "activity"], ["CastSpikiness", "Long quiet spells and sharp busy moments", 0, 1, 0.05, "spikiness"],
  ["CastMaxBodies", "People in the world at most", 0, 2000, 10, "maxBodies"], ["CastWalkersMost", "People walking in one view at most", 0, 400, 5, "walkersMost"],
  ["CastCrowdMax", "People in one crowd at most", 0, 400, 10, "crowdMax"], ["CastHostility", "Fights: 0 never, 1 fight back, 2 may start one", 0, 2, 1, "hostility"],
  ["CastTickBudgetMs", "Cast's milliseconds a tick before it holds back", 0.2, 5, 0.1, "tickBudgetMs"], ["CastLateBudget", "Share of updates late before it holds back", 0.01, 0.3, 0.01, "lateBudget"],
  ["CastSize", "Stories kept ready about the map", 0, 2000, 10, "size"], ["CastCallsPerHour", "Planner calls an hour", 0, 600, 10, "callsPerHour"],
];
/** A level's colour on the map: none clear, then cool to warm. */
export const LEVEL_COLOUR = ["#5f778c", "#a9d6f2", "#8fd9c4", "#ecb048", "#ec6a52"];

/** A level in words with its kind of place and whose it is: "busy (a beach, its own)". */
export function levelText(level: number, kind: string, auto: boolean): string {
  const place = kind ? `${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind}` : "nothing much";
  return `${LEVELS[level] ?? "?"} (${place}, ${auto ? "by its places and the hour" : "set by an admin"})`;
}

/** The readout on top: Cast on or off and its people, each survivor's view, and the governor, in plain words. */
export function readoutHtml(s: CastJson): string {
  const g = s.density.governor, pct = (v: number) => `${Math.round(v * 100)}%`;
  const lines = [
    `<p><b>Cast is ${s.enabled ? "on" : "off"}.</b> ${counted(s.counts.bodies ?? 0, "person", "people")} out of ${s.settings.maxBodies} at most; ${counted(s.counts.stories ?? 0, "story", "stories")} kept. It is ${Math.floor(s.density.hour)}:${String(Math.round((s.density.hour % 1) * 60)).padStart(2, "0")} in the game.</p>`,
    ...s.survivors.map((v) => `<p>Where <b>${esc(v.name)}</b> stands is ${esc(levelText(v.level, v.kind, v.auto))}. Cast asks ${counted(v.asked, "person", "people")} in view; ${v.near} are there, ${v.walking} of them walking (${s.density.walkersMost} at most), and ${v.coming} on their way. ${pct(v.late)} of ${esc(v.name)}&#39;s updates are late.</p>`),
    s.survivors.length ? "" : '<p class="dim">Nobody is online, so nobody\'s view is filled.</p>',
    `<p>The governor asks ${pct(g.factor)} of every level: ${esc(g.why)}. Cast's tick is ${g.ms.toFixed(2)} ms (it holds back past ${g.budgetMs}), and the worst late share ${pct(g.late)} (past ${pct(g.lateBudget)}).</p>`,
  ];
  return lines.join("");
}

export function knobsHtml(): string {
  return CAST_KNOBS.map(([name, text, lo, hi, step]) => `<label for="k-${name}">${esc(text)}</label><input id="k-${name}" type="range" min="${lo}" max="${hi}" step="${step}"><span id="v-${name}"></span>`).join("");
}

export function scenesHtml(s: CastJson): string {
  return s.scenes.map((c) => `<option value="${esc(c.id)}"${c.ok ? "" : " disabled"}>${esc(c.name)}${c.placeholder ? " (placeholder)" : ""}${c.ok ? "" : " (not yet)"}</option>`).join("");
}

export function tilesHtml(s: CastJson): string {
  const p = s.planner;
  const t: [string, string | number][] = [
    ["Bodies", s.counts.bodies!], ["Stories", s.counts.stories!], ["People kept", s.counts.people!], ["Woken", s.counts.woken!], ["Stood ahead", s.counts.ahead ?? 0], ["Ended", s.counts.done!],
    ["Reactions", s.counts.reactions!], ["Lines said", s.counts.said!], ["Cars", s.counts.cars!], ["Planner", p.model || "rules only"],
    ["Calls this hour", p.hour.calls], ["Spent", `$${p.cost.toFixed(4)}`], ["Plans taken", `${p.applied} of ${p.applied + p.dropped}`], ["Cast ms a tick", s.ms.toFixed(2)],
  ];
  return t.map(([k, v]) => `<div class="tile"><b>${esc(String(v))}</b><span>${esc(k)}</span></div>`).join("");
}

/** The stories under way, then the first forty only planned. */
export function storiesHtml(s: CastJson): string {
  const live = s.stories.filter((st) => st.phase !== "planned"), planned = s.stories.filter((st) => st.phase === "planned").slice(0, 40);
  return live.concat(planned).map((st) => {
    const choices = esc(Object.entries(st.choices).map(([a, b]) => `${a}: ${b}`).join(", "));
    const lines = Object.values(st.slots).map((l) => `<br>“${esc(l)}”`).join("");
    const met = st.engaged.length ? `<br>met ${esc(st.engaged.join(", "))}` : "";
    const end = st.phase === "planned" || st.phase === "done" ? "" : `<button data-retire="${esc(st.id)}">End</button>`;
    return `<tr><td>${esc(st.scene)} <span class="dim">${esc(st.id)}</span></td><td class="${st.phase === "planned" ? "dim" : "warn"}">${esc(st.phase)}</td><td>${st.people}</td><td class="dim">${choices}${lines}${met}</td><td>${end}</td></tr>`;
  }).join("");
}

export function peopleHtml(s: CastJson): string {
  const rows = s.people.map((p) => {
    const life = p.want ? `<div class="dim">wants ${esc(p.want)} · struggles with ${esc(p.struggle ?? "")} · hopes for ${esc(p.hope ?? "")}</div>` : "";
    const facts = p.facts.length ? `<div>${p.facts.map(esc).join(" · ")}</div>` : "";
    const knows = Object.entries(p.knows).map(([n, r]) => `${esc(n)} ${r.stance > 0.1 ? "likes" : r.stance < -0.1 ? "dislikes" : "knows"} (${r.met}×)`).join(", ");
    return `<div class="person"><b>${esc(p.name)}</b> <span class="dim">${esc(p.kind)}${p.person !== null ? ` · named person ${p.person}` : ""}${p.dead ? " · dead" : ""}${p.story ? ` · in ${esc(p.story)}` : ""}</span>${life}${facts}${knows ? `<div class="dim">${knows}</div>` : ""}</div>`;
  });
  return rows.join("") || '<p class="dim">Nobody yet: people become featured when a player engages them, or play a featured part.</p>';
}

export function decisionsHtml(s: CastJson): string {
  return s.decisions.map((d) => `<tr><td>${d.t}</td><td>${esc(d.point)}</td><td class="dim">${esc(d.policy)}</td><td>${esc(d.choice.slice(0, 160))}</td><td class="dim">${esc(d.why)}</td></tr>`).join("");
}

/** A mark on the map: a filled box, or a word where `text` is given. */
export interface CastMark {
  x: number;
  y: number;
  w: number;
  h: number;
  colour: string;
  alpha: number;
  text?: string;
  /** Its edge drawn, not filled. */
  edge?: boolean;
}

/** A region's square on the map, `side` pixels across: the map runs north up and x west, as the ground's picture does. */
export function regionBox(s: CastJson, i: number, side: number): { x: number; y: number; w: number; h: number } {
  const d = s.density, x0 = (i % d.cols) * d.region, z0 = Math.floor(i / d.cols) * d.region;
  const [ax, ay] = toPixel(sizeOf(s), x0, z0, side), [bx, by] = toPixel(sizeOf(s), x0 + d.region, z0 + d.region, side);
  return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) };
}

const sizeOf = (s: CastJson) => ({ sizeX: s.size.x, sizeZ: s.size.z });

/** The middle of a region, in the world's metres. */
export function regionCentre(s: CastJson, i: number): { x: number; z: number } {
  const d = s.density;
  return { x: ((i % d.cols) + 0.5) * d.region, z: (Math.floor(i / d.cols) + 0.5) * d.region };
}

/** The region holding a place of the world, or -1 off the map. */
export function regionAt(s: CastJson, x: number, z: number): number {
  const d = s.density;
  if (x < 0 || z < 0 || x >= s.size.x || z >= s.size.z) return -1;
  return Math.floor(z / d.region) * d.cols + Math.floor(x / d.region);
}

/** The place of the world under a point of the map, `side` pixels across. */
export function placeUnder(s: CastJson, px: number, py: number, side: number): { x: number; z: number } {
  const [x, z] = toWorld(sizeOf(s), px, py, side);
  return { x, z };
}

/**
 * The map's marks over the ground, `side` pixels square: each region whose places have been read shaded in its level's
 * colour (an admin's edged blue), the chosen region edged dark, the stories (planned small and grey, under way larger and
 * amber), the place chosen to play at, and the survivors, a box and a name each.
 */
export function castMarks(side: number, s: CastJson, chosen = -1, at: { x: number; z: number } | null = null): CastMark[] {
  const out: CastMark[] = [];
  for (const r of s.density.levels) {
    const b = regionBox(s, r.i, side);
    out.push({ ...b, colour: LEVEL_COLOUR[r.level] ?? "#5f778c", alpha: r.level === 0 ? 0.08 : 0.18 + r.level * 0.1 });
    if (!r.auto) out.push({ ...b, colour: "#24588d", alpha: 0.9, edge: true });
  }
  if (chosen >= 0) out.push({ ...regionBox(s, chosen, side), colour: "#0b1a2a", alpha: 1, edge: true });
  const w = sizeOf(s);
  for (const st of s.stories) {
    const big = st.phase !== "planned", d = big ? 5 : 3, [x, y] = toPixel(w, st.x, st.z, side);
    out.push({ x: x - d / 2, y: y - d / 2, w: d, h: d, colour: big ? (st.phase === "done" ? "#333" : "#ecb048") : "#5f778c", alpha: big ? 1 : 0.7 });
  }
  if (at) {
    const [x, y] = toPixel(w, at.x, at.z, side);
    out.push({ x: x - 6, y: y - 6, w: 12, h: 12, colour: "#ec6a52", alpha: 1, edge: true });
  }
  for (const p of s.players) {
    const [x, y] = toPixel(w, p.x, p.z, side);
    out.push({ x: x - 4, y: y - 4, w: 8, h: 8, colour: "#0b1a2a", alpha: 1 }, { x: x + 6, y: y + 4, w: 0, h: 0, colour: "#0b1a2a", alpha: 1, text: p.name });
  }
  return out;
}

/** The region an arrow key moves the chosen one to, as the map shows it (left is west, so x up); the same at an edge,
 * and null for any other key. */
export function stepRegion(s: CastJson, i: number, key: string): number | null {
  const d = s.density, col = i % d.cols, row = Math.floor(i / d.cols);
  const to: Record<string, [number, number]> = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
  const step = to[key];
  if (!step) return null;
  const c = Math.min(d.cols - 1, Math.max(0, col + step[0])), r = Math.min(d.rows - 1, Math.max(0, row + step[1]));
  return r * d.cols + c;
}

/** The level a key sets: 0 to 4 for none to busy, A for its own again; null for any other key. */
export function levelKey(key: string): string | null {
  if (/^[0-4]$/.test(key)) return LEVELS[Number(key)]!;
  return key === "a" || key === "A" ? "auto" : null;
}

/** The console line that sets a region's level ("auto" gives it back to its places). */
export function regionLine(s: CastJson, i: number, level: string): string {
  const c = regionCentre(s, i);
  return `cast region ${Math.round(c.x)} ${Math.round(c.z)} ${level}`;
}

/** The console line that plays a scene (`scene:<id>`) or a mix (`mix:<id>`) at a place, so many people, there at once
 * or walking in. */
export function playLine(what: string, count: number, now: boolean, at: { x: number; z: number }): string {
  const colon = what.indexOf(":"), kind = what.slice(0, colon), id = what.slice(colon + 1);
  const tail = `${Math.max(1, Math.round(count))}${now ? " now" : ""} at ${Math.round(at.x)} ${Math.round(at.z)}`;
  return kind === "mix" ? `cast crowd ${id} ${tail}` : `cast play ${id} ${tail}`;
}

/** The panel beside the map: the chosen region and its level buttons, and the place chosen with what to play there. */
export function placeHtml(s: CastJson, chosen: number, at: { x: number; z: number } | null): string {
  const r = chosen >= 0 ? s.density.levels.find((l) => l.i === chosen) : undefined, c = chosen >= 0 ? regionCentre(s, chosen) : null;
  const region = c
    ? `<p>The region about ${Math.round(c.x)}, ${Math.round(c.z)} is ${r ? esc(levelText(r.level, r.kind, r.auto)) : "not read yet: nobody has been near it"}.</p>` +
      `<p class="levels">${[...LEVELS, "auto"].map((l, k) => `<button data-level="${l}"${r && (l === "auto" ? r.auto : !r.auto && r.level === k) ? ' class="go"' : ""}>${k < 5 ? `${k} ${l}` : "A its own"}</button>`).join("")}</p>`
    : '<p class="dim">Click a region on the map to choose it.</p>';
  const options = `<optgroup label="Mixes">${s.mixes.map((m) => `<option value="mix:${esc(m.id)}">${esc(m.name)}</option>`).join("")}</optgroup>` +
    `<optgroup label="Scenes">${s.scenes.filter((c) => c.ok && !c.placeholder).map((c) => `<option value="scene:${esc(c.id)}">${esc(c.name)}</option>`).join("")}</optgroup>`;
  const place = at
    ? `<p>At ${Math.round(at.x)}, ${Math.round(at.z)}: <select id="what" aria-label="Scene or mix to play">${options}</select> with <input id="count" type="number" min="1" max="400" value="30" aria-label="People" style="width:5em"> people <label><input id="now" type="checkbox"> there at once</label> <button id="playHere">Play here</button></p>`
    : '<p class="dim">The place you click is where Play here plays.</p>';
  return region + place + '<p class="dim">With the map in focus, the arrow keys move the chosen region; 0 to 4 set it none to busy; A gives it back to its own.</p>';
}

function options(none: string, list: readonly { id: number; text: string }[], at: number | null | undefined): string {
  return `<option value="">${esc(none)}</option>` + list.map((o) => `<option value="${o.id}"${o.id === at ? " selected" : ""}>${esc(o.text)} (${o.id})</option>`).join("");
}

/** Each look's population and outfit, and each role's named person, as selects the page's wiring sends on change. */
export function castingHtml(s: CastJson): string {
  const pops = s.store.populations.map((p) => ({ id: p.id, text: p.label })), outfits = s.store.outfits.map((o) => ({ id: o.id, text: o.name }));
  const people = s.store.people.map((p) => ({ id: p.id, text: p.name }));
  const looks = s.looks.map((l) => `<tr><td>${esc(l.id)} <span class="dim">${esc(l.note)}</span></td>` +
    `<td><select data-look="${esc(l.id)}" data-field="population">${options(`its own (${l.population ?? "city"})`, pops, l.chosen.population)}</select></td>` +
    `<td><select data-look="${esc(l.id)}" data-field="outfit">${options("its own clothes", outfits, l.chosen.outfit)}</select></td></tr>`).join("");
  const roles = s.roles.map((r) => `<tr><td>${esc(r.scene)} · ${esc(r.role)}</td><td><select data-role="${esc(r.key)}">${options("anyone of its kinds", people, r.person)}</select></td></tr>`).join("");
  return `<table><thead><tr><th>Look</th><th>Population</th><th>Outfit</th></tr></thead><tbody>${looks}</tbody></table>` +
    `<table><thead><tr><th>Role</th><th>Named person</th></tr></thead><tbody>${roles}</tbody></table>`;
}

/** What each part of the page shows, by element id; the knobs, the scene list and the casting only the first time. */
export function castView(s: CastJson, first: boolean): Record<string, string> {
  return {
    readout: readoutHtml(s), tiles: tilesHtml(s), state: s.enabled ? '<span class="well">on</span>' : '<span class="warn">off</span>', toggle: s.enabled ? "Turn Cast off" : "Turn Cast on",
    stories: storiesHtml(s), people: peopleHtml(s), decisions: decisionsHtml(s), ...(first ? { knobs: knobsHtml(), scene: scenesHtml(s), casting: castingHtml(s) } : {}),
  };
}
