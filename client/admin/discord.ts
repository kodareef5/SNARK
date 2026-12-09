// The Discord page: the cluster's server feeds (server/admin/discord-routes.ts), a form to make or change one, a test
// post's answer, and the sign-in report of the world that answers.

import { EVERY_MAP, FEED_NAME_MAX, TOPICS, TOPICS_ON, TOPIC_WORDS, type FeedAnswer, type FeedChange, type FeedMaps, type FeedRow, type FeedsState, type Topic } from "../../shared/discord-feeds.ts";
import { RANK_NAMES } from "../../shared/ranks.ts";
import { $, esc } from "./dom.ts";
import "./shell.ts";

const POLL_MS = 10_000;

const S = {
  state: null as FeedsState | null,
  /** The feed the form edits: null for a new one, undefined while the form is shut. */
  editing: undefined as number | null | undefined,
  busy: false,
  /** Discord's last answer to a test, by feed id. */
  tested: new Map<number, { ok: boolean; why: string }>(),
};

function say(text: string, kind = "dim"): void {
  $("msg").textContent = text;
  $("msg").className = kind;
}

async function call(path: string, init: RequestInit = {}): Promise<{ status: number; answer: Record<string, unknown> }> {
  try {
    const r = await fetch(path, { cache: "no-store", ...init });
    return { status: r.status, answer: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  } catch {
    return { status: 0, answer: {} };
  }
}

const post = (path: string, sent: unknown) => call(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sent) });

/** A world's name, or its number where the cluster no longer lists it. */
function worldName(id: number): string {
  return S.state?.worlds.find((w) => w.id === id)?.name ?? `world ${id}`;
}

function mapsText(maps: FeedMaps): string {
  return maps === EVERY_MAP ? "Every map" : maps.map(worldName).join(", ");
}

function feedHtml(f: FeedRow): string {
  const off = f.may ? "" : " disabled";
  const tested = S.tested.get(f.id);
  const made = new Date(f.made).toLocaleString();
  return `<article class="discord-feed">
    <h3>${esc(f.name)}</h3>
    <p class="faint">${f.webhook ? esc(f.webhook) : "No webhook"}</p>
    <p><b>Maps:</b> ${esc(mapsText(f.maps))}</p>
    <p><b>Topics:</b> ${esc(f.topics.map((t) => TOPIC_WORDS[t]).join("; "))}</p>
    <p class="faint">Made by ${esc(f.by)}, ${esc(made)}</p>
    ${f.fault ? `<p class="bad">Discord turned this webhook off: ${esc(f.fault)}</p>` : ""}
    <div class="bar">
      <button data-edit="${f.id}"${off}>Edit</button>
      <button data-test="${f.id}"${off || (f.webhook ? "" : " disabled")}>Test</button>
      <button data-remove="${f.id}"${off}>Remove</button>
    </div>
    ${tested ? `<p class="${tested.ok ? "well" : "bad"}" role="status">${esc(tested.why)}</p>` : ""}
  </article>`;
}

function drawFeeds(): void {
  const s = S.state;
  if (!s) return;
  $("feeds").innerHTML = s.feeds.length ? s.feeds.map(feedHtml).join("") : `<p class="dim">No feed yet.</p>`;
  $("rank").textContent = `This page talks to ${worldName(s.world)}, where you have the ${RANK_NAMES[s.rank] ?? "unknown"} rank.`;
  $<HTMLButtonElement>("new-feed").disabled = !s.own || S.busy;
  $("signin").hidden = s.own;
  $<HTMLAnchorElement>("settings-link").href = `/admin/worlds/${s.cluster ? s.world : "local"}/settings/`;
}

function tick(name: string, value: string, label: string, on: boolean, disabled: boolean): string {
  return `<label class="discord-tick"><input type="checkbox" name="${name}" value="${esc(value)}"${on ? " checked" : ""}${disabled ? " disabled" : ""}> ${esc(label)}</label>`;
}

/** Fills the form for feed `id`, or for a new feed. */
function openForm(id: number | null): void {
  const s = S.state;
  if (!s) return;
  const f = id === null ? null : s.feeds.find((row) => row.id === id) ?? null;
  if (id !== null && !f) return;
  S.editing = id;
  $("form-title").textContent = f ? `Edit ${f.name}` : "New feed";
  $("form-closed").hidden = true;
  $("form").hidden = false;
  $("form-why").textContent = "";
  const name = $<HTMLInputElement>("name");
  name.maxLength = FEED_NAME_MAX;
  name.value = f?.name ?? "";
  const hook = $<HTMLInputElement>("webhook");
  hook.value = "";
  $("webhook-hint").textContent = f ? `Leave it empty to keep ${f.webhook || "no webhook"}.` : "Paste the webhook URL Discord gave you.";
  const closed = !s.own || (f !== null && !f.may);
  $("form-rank").textContent = !s.own ? "Making a feed needs an admin's rank." : closed ? "Changing this feed needs a higher rank." : "";
  const maps = f?.maps ?? [s.world];
  const every = maps === EVERY_MAP;
  const only = !s.wide;
  $("maps-rank").textContent = only ? `Only ${worldName(s.world)}: a feed of more maps needs the cluster rank.` : "";
  $("maps").innerHTML = tick("every", EVERY_MAP, "Every map, now and later", every, closed || only) +
    s.worlds.map((w) => tick("map", String(w.id), w.name, !every && maps.includes(w.id), closed || every || (only && w.id !== s.world))).join("");
  const topics = f?.topics ?? TOPICS_ON;
  $("topics").innerHTML = TOPICS.map((t) => tick("topic", t, TOPIC_WORDS[t], topics.includes(t), closed)).join("");
  name.disabled = hook.disabled = $<HTMLButtonElement>("save").disabled = closed;
  if (!closed) name.focus();
}

function closeForm(): void {
  S.editing = undefined;
  $("form").hidden = true;
  $("form-closed").hidden = false;
  $("form-title").textContent = "New feed";
}

function ticked(name: string): string[] {
  return [...$("form").querySelectorAll<HTMLInputElement>(`input[name="${name}"]:checked`)].map((i) => i.value);
}

function change(): FeedChange {
  const every = ticked("every").length > 0;
  return {
    id: S.editing ?? null,
    name: $<HTMLInputElement>("name").value.trim(),
    webhook: $<HTMLInputElement>("webhook").value.trim(),
    maps: every ? EVERY_MAP : ticked("map").map(Number),
    topics: ticked("topic") as Topic[],
  };
}

function answerOf(a: Record<string, unknown>, status: number): FeedAnswer {
  const why = typeof a.why === "string" ? a.why : status === 0 ? "The world did not answer." : `The world answered ${status}.`;
  return { ok: a.ok === true, why, ...(typeof a.id === "number" ? { id: a.id } : {}), ...(a.state ? { state: a.state as FeedsState } : {}) };
}

async function busy<T>(work: () => Promise<T>): Promise<T> {
  S.busy = true;
  drawFeeds();
  try {
    return await work();
  } finally {
    S.busy = false;
    drawFeeds();
  }
}

async function save(): Promise<void> {
  const sent = change();
  const { status, answer } = await busy(() => post("/admin/discord/save", sent));
  const a = answerOf(answer, status);
  if (a.state) S.state = a.state;
  if (!a.ok) {
    $("form-why").textContent = a.why;
    $("form-why").className = "bad";
    drawFeeds();
    return;
  }
  closeForm();
  say(a.why || "Saved.", "well");
  drawFeeds();
}

async function test(id: number): Promise<void> {
  S.tested.set(id, { ok: true, why: "Sending a test line…" });
  drawFeeds();
  const { status, answer } = await busy(() => post("/admin/discord/test", { id }));
  const a = answerOf(answer, status);
  S.tested.set(id, { ok: a.ok, why: a.why });
  drawFeeds();
}

async function remove(id: number): Promise<void> {
  const f = S.state?.feeds.find((row) => row.id === id);
  if (!f || !confirm(`Remove the feed ${f.name}? Its webhook stays in Discord.`)) return;
  const { status, answer } = await busy(() => post("/admin/discord/remove", { id }));
  const a = answerOf(answer, status);
  if (a.state) S.state = a.state;
  if (S.editing === id && a.ok) closeForm();
  say(a.why || (a.ok ? "Removed." : "Not removed."), a.ok ? "well" : "bad");
  drawFeeds();
}

async function load(): Promise<void> {
  const { status, answer } = await call("/admin/discord/state");
  if (status !== 200 || !Array.isArray(answer.feeds)) {
    say(status === 0 ? "The world did not answer. Trying again." : `The feeds could not be read: ${String(answer.why ?? answer.error ?? status)}.`, "bad");
    return;
  }
  S.state = answer as unknown as FeedsState;
  if (!$("msg").classList.contains("well")) say("");
  drawFeeds();
}

async function poll(): Promise<void> {
  // A form being filled in is left as it is; its world list is the one it opened with.
  if (S.editing === undefined && !S.busy) await load();
  setTimeout(() => void poll(), POLL_MS);
}

async function signin(): Promise<void> {
  const out = $("signin");
  const ask = $<HTMLButtonElement>("signin-ask");
  ask.disabled = true;
  out.hidden = false;
  out.textContent = "Asking Discord…";
  const { status, answer } = await call("/admin/discord/signin");
  const lines = Array.isArray(answer.lines) ? answer.lines.filter((l): l is string => typeof l === "string") : null;
  out.textContent = lines ? lines.join("\n") || "Nothing to say." : status === 0 ? "The world did not answer." : `The world answered ${status}.`;
  ask.disabled = false;
}

$("feeds").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
  if (!b || b.disabled) return;
  if (b.dataset.edit) openForm(Number(b.dataset.edit));
  else if (b.dataset.test) void test(Number(b.dataset.test));
  else if (b.dataset.remove) void remove(Number(b.dataset.remove));
});
$("maps").addEventListener("change", (e) => {
  const input = e.target as HTMLInputElement;
  if (input.name !== "every") return;
  const s = S.state;
  for (const box of $("maps").querySelectorAll<HTMLInputElement>('input[name="map"]')) {
    box.disabled = input.checked || (!!s && !s.wide && Number(box.value) !== s.world);
    if (input.checked) box.checked = false;
  }
});
$("new-feed").onclick = () => openForm(null);
$("cancel").onclick = () => {
  closeForm();
  void load();
};
$("form").onsubmit = (e) => {
  e.preventDefault();
  if (!S.busy) void save();
};
$("signin-ask").onclick = () => void signin();

void poll();
void signin();
