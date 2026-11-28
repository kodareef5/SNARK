import { adminContext } from "./shell.ts";
// The admin's Cast page: what the city's background people are doing (server/admin/cast.ts's cast.json, every two seconds)
// and what an admin does to it. Levels and plays go as `cast` console lines (POST cast, op console), so the page and the
// game share one path; the knobs, stories and casting go as their own acts. What it shows is made in
// client/core/admin/cast.ts; this is the page's wiring.

import { $, ask } from "./dom.ts";
import { CAST_KNOBS, castingHtml, castMarks, castView, levelKey, placeHtml, placeUnder, playLine, regionAt, regionCentre, regionLine, stepRegion, type CastJson } from "../core/admin/cast.ts";

let last: CastJson | null = null;
/** The region chosen on the map, and the place to play at. */
let chosen = -1;
let at: { x: number; z: number } | null = null;
let ground: HTMLCanvasElement | null = null;

async function post(body: object): Promise<{ ok: boolean; why: string; said?: string }> {
  const r = await fetch((await adminContext()).api("cast"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return (await r.json()) as { ok: boolean; why: string; said?: string };
}

async function act(body: object): Promise<void> {
  const j = await post(body);
  $("msg").textContent = j.ok ? "Done." : j.why;
  void refresh(true);
}

/** Runs a cast console line and shows what it said. */
async function line(text: string): Promise<void> {
  const j = await post({ op: "console", line: text });
  $("said").textContent = j.ok ? (j.said ?? "") : j.why;
  void refresh(true);
}

/** The relief picture under the map, once. */
async function readGround(): Promise<void> {
  if (ground) return;
  const r = await fetch((await adminContext()).api("terrain.rgba"), { cache: "no-store" });
  if (!r.ok) return;
  const bytes = new Uint8ClampedArray(await r.arrayBuffer()), n = Math.round(Math.sqrt(bytes.length / 4));
  const c = document.createElement("canvas");
  [c.width, c.height] = [n, n];
  c.getContext("2d")!.putImageData(new ImageData(bytes, n, n), 0, 0);
  ground = c;
}

function drawMap(): void {
  const s = last, c = $<HTMLCanvasElement>("map");
  if (!s) return;
  const g = c.getContext("2d")!;
  g.fillStyle = "#18314a";
  g.fillRect(0, 0, c.width, c.height);
  if (ground) g.drawImage(ground, 0, 0, c.width, c.height);
  g.font = "12px sans-serif";
  g.lineWidth = 2;
  for (const m of castMarks(c.width, s, chosen, at)) {
    g.globalAlpha = m.alpha;
    if (m.text) {
      g.fillStyle = m.colour;
      g.fillText(m.text, m.x, m.y);
    } else if (m.edge) {
      g.strokeStyle = m.colour;
      g.strokeRect(m.x + 1, m.y + 1, Math.max(1, m.w - 2), Math.max(1, m.h - 2));
    } else {
      g.fillStyle = m.colour;
      g.fillRect(m.x, m.y, m.w, m.h);
    }
  }
  g.globalAlpha = 1;
}

/** The panel beside the map, drawn again whenever the choice changes, with its buttons wired. */
function drawPlace(): void {
  if (!last) return;
  const what = document.querySelector<HTMLSelectElement>("#what")?.value, count = document.querySelector<HTMLInputElement>("#count")?.value, now = document.querySelector<HTMLInputElement>("#now")?.checked;
  $("place").innerHTML = placeHtml(last, chosen, at);
  if (what) $<HTMLSelectElement>("what").value = what;
  if (count) $<HTMLInputElement>("count").value = count;
  if (now !== undefined && document.querySelector("#now")) $<HTMLInputElement>("now").checked = now;
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-level]")) b.onclick = () => chosen >= 0 && void line(regionLine(last!, chosen, b.dataset.level!));
  const play = document.querySelector<HTMLButtonElement>("#playHere");
  if (play) play.onclick = () => at && void line(playLine($<HTMLSelectElement>("what").value, Number($<HTMLInputElement>("count").value) || 1, $<HTMLInputElement>("now").checked, at));
}

function choose(i: number, place: { x: number; z: number } | null): void {
  chosen = i;
  at = place;
  drawMap();
  drawPlace();
}

async function refresh(again = false): Promise<void> {
  const s = (last = (await (await ask("cast.json")).json()) as CastJson);
  const first = !$("knobs").childElementCount;
  // The casting is drawn again only after an act, so a select is not reset while it is open.
  if (again && !first) $("casting").innerHTML = castingHtml(s);
  for (const [id, html] of Object.entries(castView(s, first))) $(id).innerHTML = html;
  for (const [name, , , , , field] of CAST_KNOBS) {
    const input = $<HTMLInputElement>(`k-${name}`), v = String(s.settings[field]);
    if (first) input.onchange = () => void act({ op: "set", name, value: input.value });
    if (document.activeElement !== input) input.value = v;
    $(`v-${name}`).textContent = v;
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-retire]")) b.onclick = () => void act({ op: "retire", story: b.dataset.retire });
  const id = (v: string) => (v === "" ? null : Number(v));
  for (const sel of document.querySelectorAll<HTMLSelectElement>("[data-look]")) sel.onchange = () => void act({ op: "look", look: sel.dataset.look, [sel.dataset.field!]: id(sel.value) });
  for (const sel of document.querySelectorAll<HTMLSelectElement>("[data-role]")) {
    const [scene, role] = sel.dataset.role!.split("/");
    sel.onchange = () => void act({ op: "role", scene, role, person: id(sel.value) });
  }
  if (first) {
    // The first survivor's region is chosen to begin with.
    const p = s.players[0];
    if (p) chosen = regionAt(s, p.x, p.z);
    drawPlace();
  } else if (!document.querySelector("#place select:focus, #place input:focus")) drawPlace();
  drawMap();
}

const map = $<HTMLCanvasElement>("map");
map.onclick = (e) => {
  if (!last) return;
  const r = map.getBoundingClientRect();
  const place = placeUnder(last, ((e.clientX - r.left) / r.width) * map.width, ((e.clientY - r.top) / r.height) * map.height, map.width);
  const i = regionAt(last, place.x, place.z);
  if (i >= 0) choose(i, place);
  map.focus();
};
map.onkeydown = (e) => {
  if (!last || chosen < 0) return;
  const to = stepRegion(last, chosen, e.key);
  if (to !== null) {
    e.preventDefault();
    return choose(to, regionCentre(last, to));
  }
  const level = levelKey(e.key);
  if (level) {
    e.preventDefault();
    void line(regionLine(last, chosen, level));
  }
};

const tick = () => void refresh().catch((e: unknown) => ($("msg").textContent = String(e)));
$("toggle").onclick = () => void act({ op: "set", name: "CastEnabled", value: last?.enabled ? "false" : "true" });
$("spawn").onclick = () => void act({ op: "spawn", scene: $<HTMLSelectElement>("scene").value });
void readGround().then(drawMap);
tick();
setInterval(tick, 2000);
