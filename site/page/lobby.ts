// The lobby page's list: it asks the lists site.json names once a minute while the page is seen, and shows what they
// give. With ?test in the address it shows sample worlds and asks nothing. What a list says is strangers' text, so it
// is only ever written as text.
import { worldUrl } from "../../client/core/address.ts";
import type { Listing } from "../../client/core/directories.ts";
import { eachDrawn, hasRoom, hourWords, lobby, lobbyTotals, peaksRead, playTarget, releaseBehind, spanWords, type LobbyState } from "../../client/core/lobby.ts";
import { sampleAnswers, sampleNamed } from "../../client/core/lobby-samples.ts";

// As often as a world announces: a list has nothing newer between.
const EVERY_MS = 60_000;
const SAID: Record<LobbyState, string> = {
  loading: "Finding worlds…",
  open: "",
  empty: "No world is online.",
  full: "Every world is full.",
  unreachable: "The world list did not answer. It is asked again every minute.",
};

const at = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const section = at("worlds"), list = at("list"), said = at("said"), totals = at("totals"), play = at<HTMLAnchorElement>("play"), playOn = at("play-on");
const lists = (section.dataset.directories ?? "").split(" ").filter(Boolean).map((d) => new URL(d, location.href).href);
/** The newest release the changelog names, which the build wrote here. */
const newest = section.dataset.release ?? "";
const sample = sampleNamed(location.search);

let now = lobby(undefined);
let asked = 0, answered = 0, drawn = "";
/** The worlds whose details are open, by address: a refresh leaves them open. */
const opened = new Set<string>();

function el<K extends keyof HTMLElementTagNameMap>(tag: K, style = "", text = ""): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  if (style) made.className = style;
  if (text) made.textContent = text;
  return made;
}

/** `made` kept from a screen reader, which is told the same in words beside it. */
const unread = <E extends HTMLElement>(made: E): E => (made.setAttribute("aria-hidden", "true"), made);
const noun = (n: number, one: string): string => (n === 1 ? one : `${one}s`);
/** A count as a person reads it: 9,999. */
const figure = (n: number): string => n.toLocaleString();

/** One fact of a world's details: its name and what the listing says. */
function fact(name: string, value: (string | Node)[], style = ""): HTMLDivElement {
  const row = el("div", style), says = el("dd");
  says.append(...value);
  row.append(el("dt", "", name), says);
  return row;
}

/** A world's hourly peaks as a chart: a bar for each hour heard, a gap for one unheard, the day's peak named. The counts are the world's own word. */
function history(w: Listing): HTMLElement {
  const chart = el("figure", "history"), caption = el("figcaption"), read = peaksRead(w.peaks);
  chart.append(caption);
  if (!read) {
    caption.textContent = w.peaks.length ? "The list heard nothing from it in the last day." : "This list keeps no history.";
    return chart;
  }
  const peak = `Peak ${figure(read.most)}, ${hourWords(read.mostAgo)}`;
  const readout = el("span", "readout", peak);
  caption.append(el("span", "", "Most survivors each hour, as the world reports them"), readout);
  const bars = el("ol", "peaks");
  read.hours.forEach((n, i) => {
    const ago = read.hours.length - 1 - i;
    const words = n === null ? "" : `${hourWords(ago)}: ${n < 0 ? "not heard" : figure(n)}`;
    const slot = el("li", n === null ? "before" : n < 0 ? "unheard" : "heard");
    slot.dataset.said = words;
    if (words) slot.append(el("span", "for-readers", words));
    if (n !== null && n >= 0) {
      const top = ago === read.mostAgo;
      if (top) slot.append(unread(el("b", "", figure(n))));
      const bar = unread(el("i", top ? "top" : ""));
      bar.style.setProperty("--share", String(read.most > 0 ? n / read.most : 0));
      slot.append(bar);
    }
    bars.append(slot);
  });
  // The hour under the pointer is read out in place of the peak.
  bars.addEventListener("pointerover", (event) => (readout.textContent = (event.target as Element).closest("li")?.dataset.said || peak));
  bars.addEventListener("pointerleave", () => (readout.textContent = peak));
  const axis = el("p", "axis");
  axis.append(el("span", "", "24 hours ago"), el("span", "", "now"));
  chart.append(bars, axis);
  return chart;
}

/** Everything a listing holds, for the details that open under a world. */
function details(w: Listing): HTMLElement {
  const room = hasRoom(w), box = el("div", "world-details"), facts = el("dl", "facts");
  const release: (string | Node)[] = w.version ? [`v${w.version}`] : ["Not said"];
  if (releaseBehind(w.version, newest)) release.push(el("span", "warm", ` · behind v${newest}`));
  else if (w.version && w.version === newest) release.push(" · the newest");
  const listed: (string | Node)[] = ["Not said"];
  if (w.since > 0) {
    const when = el("time", "", new Date(w.since).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }));
    when.dateTime = new Date(w.since).toISOString();
    listed.splice(0, 1, `${spanWords(Date.now() - w.since)}, since `, when);
  }
  facts.append(
    fact("Survivors", [`${figure(w.players)} of ${figure(w.max)}`, el("span", room ? "" : "warm", room ? ` · room for ${figure(w.max - w.players)}` : " · full")]),
    fact("Map", w.mapId ? [w.map, el("small", "", ` ${w.mapId}`)] : [w.map]),
    fact("Rules", [w.pve ? "PvE: tribes cannot harm each other" : "PvP: tribes can fight"]),
    fact("Access", [w.password ? "Password" : "Open"]),
    fact("Release", release),
    fact("Listed", listed),
  );
  if (w.featured) facts.append(fact("Featured", ["Put first by this list's keeper"]));
  if (w.discord) {
    const discord = el("a", "", w.discord.replace(/^https:\/\//, ""));
    discord.href = w.discord;
    discord.target = "_blank";
    discord.rel = "noopener noreferrer";
    facts.append(fact("Discord", [discord], "wide"));
  }
  facts.append(fact("Address", [el("code", "", w.address)], "wide"));
  const tags = Object.entries(w.tags);
  if (tags.length) {
    const row = el("ul", "tags");
    row.append(...tags.map(([name, value]) => {
      const tag = el("li");
      tag.append(el("span", "", name), ` ${value}`);
      return tag;
    }));
    facts.append(fact("Tags", [row], "wide"));
  }
  box.append(history(w), facts);
  return box;
}

/** A world of the list: the row that joins it, a link unless it is full, and its details under it. */
function world(w: Listing): HTMLLIElement {
  const room = hasRoom(w);
  const li = el("li", "world" + (w.featured ? " featured" : "") + (room ? "" : " full"));
  li.dataset.address = w.address;
  const join = room ? el("a", "world-join") : el("div", "world-join");
  if (room) (join as HTMLAnchorElement).href = worldUrl(w.address, location.href);
  const id = el("span", "world-id"), count = el("span", "world-count");
  id.append(el("h3", "", w.name));
  if (w.about) id.append(el("span", "world-about", w.about));
  count.append(el("b", "", figure(w.players)), ` / ${figure(w.max)}`);
  join.append(id, count, room ? unread(el("span", "arrow", "→")) : el("span", "mark warm", "Full"));

  const more = el("details"), summary = el("summary"), line = el("span", "world-line");
  if (w.featured) line.append(el("span", "mark", "Featured"));
  line.append(el("span", "", [w.map, w.pve ? "PvE" : "PvP", w.password ? "Password" : "Open"].join(" · ")));
  summary.append(line, el("span", "cue", "Details"));
  more.append(summary, details(w));
  more.open = opened.has(w.address);
  more.addEventListener("toggle", () => void (more.open ? opened.add(w.address) : opened.delete(w.address)));
  li.append(join, more);
  return li;
}

function draw(): void {
  section.dataset.state = now.state;
  said.textContent = SAID[now.state];
  const sum = lobbyTotals(now.worlds);
  totals.replaceChildren();
  if (now.state !== "loading" && now.state !== "unreachable") {
    const worlds = el("span"), survivors = el("span");
    worlds.append(el("b", "", figure(sum.worlds)), ` ${noun(sum.worlds, "world")} online`);
    survivors.append(el("b", "", figure(sum.survivors)), ` ${noun(sum.survivors, "survivor")}`);
    totals.append(worlds, survivors);
  }
  const key = JSON.stringify(now.worlds);
  if (key !== drawn) {
    // The row or the details that held the focus keep it through a refresh.
    const held = list.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    const heldAt = held?.closest<HTMLElement>(".world")?.dataset.address, heldWhat = held?.tagName === "SUMMARY" ? "summary" : ".world-join";
    list.replaceChildren(...eachDrawn(now.worlds, world));
    if (heldAt) [...list.children].find((li) => (li as HTMLElement).dataset.address === heldAt)?.querySelector<HTMLElement>(heldWhat)?.focus({ preventScroll: true });
    drawn = key;
  }
  const first = playTarget(now.worlds);
  play.href = first ? worldUrl(first.address, location.href) : "#worlds";
  playOn.textContent = first ? `${first.name} · ${figure(first.players)} of ${figure(first.max)}` : "";
}

/** What a list answers, or null when it gives nothing that parses. */
const ask = (url: string): Promise<unknown> =>
  fetch(url, { cache: "no-store", signal: AbortSignal.timeout(6000) })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);

async function refresh(): Promise<void> {
  const request = ++asked;
  const answers = await Promise.all(lists.map(ask));
  if (request !== asked) return;
  answered = performance.now();
  now = lobby(answers);
  draw();
}

if (sample) {
  // Sample worlds in place of the lists: the note that says so, with the sample shown marked among its links.
  const note = at("samples");
  note.hidden = false;
  for (const link of note.querySelectorAll("a")) if (sampleNamed(new URL(link.href).search) === sample) link.setAttribute("aria-current", "page");
  now = lobby(sampleAnswers(sample, newest, Date.now()));
  draw();
} else {
  setInterval(() => {
    if (!document.hidden) void refresh();
  }, EVERY_MS);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && performance.now() - answered >= EVERY_MS) void refresh();
  });
  draw();
  void refresh();
}
