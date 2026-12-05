// The lobby page's worlds: it asks the lists site.json names while the page is seen, each as often as the list says,
// and shows their worlds as a table that is searched, filtered, ordered and paged here. With ?test in the address it
// shows sample worlds and asks nothing. What a list says is strangers' text, so it is only ever written as text.
import { worldUrl } from "../../client/core/address.ts";
import type { Listing } from "../../client/core/directories.ts";
import { KEPT_GOOD_MS, agoWords, eachDrawn, hasRoom, hourWords, keptOf, keptRead, lobby, lobbyOf, lobbyTotals, peaksRead, playTarget, releaseBehind, spanWords, waitAgain, type Kept, type LobbyState } from "../../client/core/lobby.ts";
import { sampleAnswers, sampleNamed } from "../../client/core/lobby-samples.ts";
import { COLUMNS, VIEW, columnsOf, fold, hashOf, matching, pageOf, sortedBy, tableOf, viewOf, type Column, type Row, type View } from "../../client/core/lobby-table.ts";
import { AGAIN_HEADER } from "../../shared/listing.ts";

const SAID: Record<LobbyState, string> = {
  loading: "Finding worlds…",
  open: "",
  empty: "No world is online.",
  full: "Every world is full.",
  unreachable: "The world list did not answer. It is asked again every few minutes.",
};
const HEADS: Record<Column, string> = { name: "Name", map: "Map", type: "Type", survivors: "Survivors", peak: "Peak", release: "Release", listed: "Listed", host: "Host", tags: "Tags", discord: "Discord", about: "About" };
/** What a head says of its column when pointed at, where its one word does not. */
const HEAD_MEANS: Partial<Record<Column, string>> = { peak: "The most survivors in an hour of the last day", release: "The release the world runs", listed: "How long this list has listed it" };
/** Where the page keeps each list's last answer and the visitor's columns. */
const KEPT_KEY = "snark.lobby.lists", COLUMNS_KEY = "snark.lobby.columns";
/** A list is given this long to answer, in ms. */
const ANSWER_MS = 10_000;
/** How old the list of the `stale` sample says it is, in ms. */
const SAMPLE_OLD_MS = 6 * 60_000;

const at = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const section = at("worlds"), said = at("said"), stale = at("stale"), totals = at("totals"), play = at<HTMLAnchorElement>("play"), playOn = at("play-on");
const finder = at("finder"), q = at<HTMLInputElement>("q"), type = at<HTMLSelectElement>("type"), map = at<HTMLSelectElement>("map"), room = at<HTMLInputElement>("room"), open = at<HTMLInputElement>("open");
const chooser = at("chooser"), chosen = at("columns"), count = at("count"), matched = at("matched"), clear = at("clear"), paged = at("paged"), pagedBelow = at("paged-below"), below = at("below");
const frame = at("frame"), grid = at("table"), cols = at("cols"), heads = at("heads"), body = at<HTMLTableSectionElement>("rows"), none = at("none");
const lists = (section.dataset.directories ?? "").split(" ").filter(Boolean).map((d) => new URL(d, location.href).href);
/** The newest release the changelog names, which the build wrote here. */
const newest = section.dataset.release ?? "";
const sample = sampleNamed(location.search);
/** A screen a phone's width, which starts with fewer columns and keeps its own choice of them. */
const narrow = matchMedia("(max-width: 699px)");

/** Storage, which a browser may refuse: then nothing is kept. */
function kept(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function keep(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Shut or full: the page goes on without it.
  }
}

let now = lobby(undefined), table = tableOf(now.worlds);
let view: View = viewOf(location.hash) ?? { ...VIEW };
const columnsKey = (): string => `${COLUMNS_KEY}.${narrow.matches ? "narrow" : "wide"}`;
let columns = columnsOf(kept(columnsKey()), narrow.matches);
/** The worlds whose details are open, by address: a refresh leaves them open. */
const opened = new Set<string>();
/** The rows drawn, by address, each with what it was drawn from: a refresh draws again only the worlds that changed. */
let drawn = new Map<string, { from: string; row: HTMLTableRowElement; more?: HTMLTableRowElement }>();
/** Whether the search is being typed: its letters after the first share one step of Back. */
let typing = false;
let ids = 0;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, style = "", text = ""): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  if (style) made.className = style;
  if (text) made.textContent = text;
  return made;
}

/** `made` kept from a screen reader, which is told the same in words beside it. */
const unread = <E extends Element>(made: E): E => (made.setAttribute("aria-hidden", "true"), made);
const noun = (n: number, one: string): string => (n === 1 ? one : `${one}s`);
/** A count as a person reads it: 9,999. */
const figure = (n: number): string => n.toLocaleString();
/** `text` as what `box` says, written only where it says something else: a reader hears a change once. */
const say = (box: HTMLElement, text: string): void => void (box.textContent !== text && (box.textContent = text));
/** A place nothing is said in, drawn as a dash that is not read out. */
const nothing = (): HTMLElement => unread(el("span", "nil", "–"));

/** A small picture with its meaning in words for a reader and for a pointer. */
function icon(style: string, path: string, means: string): HTMLSpanElement {
  const box = el("span", `icon ${style}`), art = document.createElementNS("http://www.w3.org/2000/svg", "svg"), line = document.createElementNS("http://www.w3.org/2000/svg", "path");
  art.setAttribute("viewBox", "0 0 16 16");
  line.setAttribute("d", path);
  art.append(line);
  box.append(unread(art), el("span", "for-readers", means));
  box.title = means;
  return box;
}
const STAR = "M8 .8l2 5.2 5.2 2-5.2 2-2 5.2-2-5.2-5.2-2 5.2-2z", LOCK = "M4.5 7V5a3.5 3.5 0 0 1 7 0v2h.5a1 1 0 0 1 1 1v5.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1zM6 7h4V5a2 2 0 0 0-4 0z";

/** One fact of a world's details: its name and what the listing says. */
function fact(name: string, value: (string | Node)[], style = ""): HTMLDivElement {
  const row = el("div", style), says = el("dd");
  says.append(...value);
  row.append(el("dt", "", name), says);
  return row;
}

/** A world's hourly peaks as a chart: a bar for each hour heard, a gap for one unheard, the day's peak named. The counts are the world's own word. */
function chartOf(w: Listing): HTMLElement {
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

/** A world's Discord invite as a link that opens beside the page. */
function invite(w: Listing): HTMLAnchorElement {
  const link = el("a", "", w.discord.replace(/^https:\/\//, ""));
  link.href = w.discord;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.dataset.hold = "discord";
  return link;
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
  if (w.about) {
    const about = el("p", "about", w.about);
    about.dir = "auto";
    box.append(about);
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
  if (w.discord) facts.append(fact("Discord", [invite(w)], "wide"));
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
  box.append(chartOf(w), facts);
  return box;
}

/** How long a list has listed a world, as its narrow cell says it: 20 min, 3 hours, 12 days. */
const listedFor = (w: Listing): string => (w.since <= 0 ? "" : Date.now() - w.since < 60_000 ? "now" : spanWords(Date.now() - w.since).replace(/ minutes?/, " min"));

/** A cell of plain words, which a pointer reads whole where the column cuts them short. */
function words(column: Column, text: string): HTMLTableCellElement {
  const cell = el("td", `c-${column}`);
  if (!text) cell.append(nothing());
  else {
    cell.textContent = cell.title = text;
    cell.dir = "auto";
  }
  return cell;
}

/** Each column's cell for a world. */
const CELLS: Record<Column, (r: Row) => HTMLTableCellElement> = {
  name: ({ world: w }) => {
    const cell = el("th", "c-name"), line = el("span", "named"), room = hasRoom(w), name = room ? el("a", "join", w.name) : el("span", "join", w.name);
    cell.scope = "row";
    if (room) {
      (name as HTMLAnchorElement).href = worldUrl(w.address, location.href);
      name.dataset.hold = "join";
    }
    name.dir = "auto";
    name.title = w.name;
    if (w.featured) line.append(icon("star", STAR, "Featured"));
    line.append(name);
    if (w.password) line.append(icon("lock", LOCK, "Password"));
    cell.append(line);
    return cell;
  },
  map: (r) => words("map", r.world.map),
  type: (r) => el("td", "c-type", r.world.pve ? "PvE" : "PvP"),
  survivors: ({ world: w }) => {
    const cell = el("td", "c-survivors");
    // A full world's count is its size, so the mark takes the size's place.
    cell.append(el("b", "", figure(w.players)), ...(hasRoom(w) ? [` / ${figure(w.max)}`] : [" ", el("span", "mark warm", "Full")]));
    return cell;
  },
  peak: (r) => {
    const cell = el("td", "c-peak", r.peak < 0 ? "" : figure(r.peak));
    if (r.peak < 0) cell.append(nothing(), el("span", "for-readers", "No history"));
    return cell;
  },
  release: ({ world: w }) => {
    const cell = el("td", "c-release", w.version);
    if (!w.version) cell.append(nothing(), el("span", "for-readers", "Not said"));
    else if (releaseBehind(w.version, newest)) {
      cell.classList.add("warm");
      cell.title = `Behind v${newest}`;
      cell.append(el("span", "for-readers", `, behind ${newest}`));
    }
    return cell;
  },
  listed: (r) => words("listed", listedFor(r.world)),
  host: (r) => words("host", r.host),
  tags: (r) => words("tags", r.tags),
  discord: ({ world: w }) => {
    const cell = el("td", "c-discord");
    cell.append(w.discord ? invite(w) : nothing());
    return cell;
  },
  about: (r) => words("about", r.world.about),
};

/** A world's row: its name joins it unless it is full, and its last cell opens its details. */
function worldRow(r: Row): HTMLTableRowElement {
  const w = r.world, row = el("tr", "world" + (w.featured ? " featured" : "") + (hasRoom(w) ? "" : " full"));
  row.dataset.address = w.address;
  for (const column of columns) row.append(CELLS[column](r));
  const last = el("td", "c-more"), toggle = el("button", "toggle");
  toggle.type = "button";
  toggle.dataset.hold = "toggle";
  toggle.setAttribute("aria-label", `Details of ${w.name}`);
  last.append(toggle);
  row.append(last);
  return row;
}

/** The row under a world that holds its details. */
function moreRow(w: Listing): HTMLTableRowElement {
  const row = el("tr", "world-more"), cell = el("td");
  row.id = `more-${++ids}`;
  row.dataset.address = w.address;
  cell.colSpan = columns.length + 1;
  cell.append(details(w));
  row.append(cell);
  return row;
}

/** A dropdown's options made `wanted`, each a value and its words, with `value` chosen. An option that stays is not made again. */
function offer(select: HTMLSelectElement, wanted: readonly (readonly [value: string, words: string])[], value: string): void {
  wanted.forEach(([v, text], i) => {
    const option = select.options[i] ?? select.appendChild(el("option"));
    if (option.value !== v) option.value = v;
    if (option.textContent !== text) option.textContent = text;
  });
  while (select.options.length > wanted.length) select.options[select.options.length - 1]!.remove();
  if (select.value !== value) select.value = value;
}

/** The view as the search, the ticks and the dropdowns show it. */
function drawFinder(): void {
  if (q.value.trim() !== view.q.trim()) q.value = view.q;
  room.checked = view.room;
  open.checked = view.open;
  offer(type, [["", "Any type"], ["pvp", `PvP (${figure(table.pvp)})`], ["pve", `PvE (${figure(table.pve)})`]], view.type);
  const named = table.maps.find((m) => m.key === fold(view.map))?.name ?? view.map;
  // A map the address names and no world is on keeps its place, so the dropdown says what is asked.
  offer(map, [["", "Any map"], ...table.maps.map((m) => [m.name, `${m.name} (${figure(m.count)})`] as const), ...(view.map && !table.maps.some((m) => m.name === named) ? [[named, `${named} (0)`] as const] : [])], named);
}

/** The table's columns and heads, for the columns chosen. Every row is drawn again after. */
function drawHeads(): void {
  for (const column of COLUMNS) section.style.setProperty(`--on-${column}`, columns.includes(column) ? "1" : "0");
  cols.replaceChildren(...columns.map((column) => el("col", `col-${column}`)), el("col", "col-more"));
  const last = el("th", "c-more");
  last.scope = "col";
  last.append(el("span", "for-readers", "Details"));
  heads.replaceChildren(...columns.map((column) => {
    const head = el("th", `c-${column}`), press = el("button", "", HEADS[column]);
    head.scope = "col";
    head.dataset.column = column;
    press.type = "button";
    if (HEAD_MEANS[column]) press.title = HEAD_MEANS[column];
    head.append(press);
    return head;
  }), last);
  for (const tick of chosen.querySelectorAll<HTMLInputElement>("input")) tick.checked = columns.includes(tick.value as Column);
  drawn = new Map();
}

/** The page of the worlds the view keeps: the count, the rows, and where the page stands among the pages. */
function drawRows(): void {
  const found = matching(table, view), page = pageOf(found.length, view.page), all = table.rows.length;
  for (const head of heads.children) if ((head as HTMLElement).dataset.column) head.setAttribute("aria-sort", (head as HTMLElement).dataset.column !== view.sort ? "none" : view.desc ? "descending" : "ascending");
  const some = found.length < all ? ` of ${figure(all)} ${noun(all, "world")}` : ` ${noun(all, "world")}`;
  if (matched.textContent !== figure(found.length) + some) matched.replaceChildren(el("b", "", figure(found.length)), some);
  clear.hidden = hashOf({ ...view, page: 1 }) === "";
  none.hidden = found.length > 0;
  below.hidden = page.pages < 2;
  say(paged, page.pages < 2 ? "" : `${figure(page.from + 1)}–${figure(page.to)}`);
  say(pagedBelow, `Page ${figure(page.page)} of ${figure(page.pages)}`);
  for (const press of section.querySelectorAll<HTMLElement>("[data-page]")) {
    const back = press.dataset.page === "first" || press.dataset.page === "previous";
    press.hidden = page.pages < 2;
    // A press at the end stays a button, so the keyboard's place is not lost with it.
    press.setAttribute("aria-disabled", String(back ? page.page === 1 : page.page === page.pages));
  }

  const next: typeof drawn = new Map(), wanted: HTMLTableRowElement[] = [];
  eachDrawn(found.slice(page.from, page.to), (r) => {
    const w = r.world, from = `${JSON.stringify(w)} ${listedFor(w)}`, had = drawn.get(w.address);
    const made = had?.from === from ? had : { from, row: worldRow(r) }, shown = opened.has(w.address);
    if (shown) made.more ??= moreRow(w);
    const toggle = made.row.querySelector(".toggle")!;
    made.row.classList.toggle("open", shown);
    toggle.setAttribute("aria-expanded", String(shown));
    if (shown) toggle.setAttribute("aria-controls", made.more!.id);
    else toggle.removeAttribute("aria-controls");
    next.set(w.address, made);
    wanted.push(made.row, ...(shown ? [made.more!] : []));
  });
  drawn = next;

  // The rows that stay are left where they are: the scroll, a pointer and the keyboard's place stay with them.
  const held = body.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
  const heldAt = held?.closest("tr")?.dataset.address, heldWhat = held?.dataset.hold;
  let place = body.firstChild;
  for (const row of wanted) {
    if (row === place) place = place.nextSibling;
    else body.insertBefore(row, place);
  }
  while (place) {
    const gone = place;
    place = place.nextSibling;
    gone.remove();
  }
  if (held && document.activeElement !== held) (held.isConnected ? held : wanted.find((row) => row.dataset.address === heldAt)?.querySelector<HTMLElement>(`[data-hold="${heldWhat}"]`))?.focus({ preventScroll: true });
}

/** Set while a list does not answer and its last answer is shown: when the oldest such answer came, and whether other lists do answer. */
let old: { since: number; part: boolean } | undefined;

function draw(): void {
  section.dataset.state = now.state;
  say(said, SAID[now.state]);
  const listed = now.state === "open" || now.state === "full", sum = lobbyTotals(now.worlds);
  totals.replaceChildren();
  if (now.state !== "loading" && now.state !== "unreachable") {
    const worlds = el("span"), survivors = el("span");
    worlds.append(el("b", "", figure(sum.worlds)), ` ${noun(sum.worlds, "world")} online`);
    survivors.append(el("b", "", figure(sum.survivors)), ` ${noun(sum.survivors, "survivor")}`);
    totals.append(worlds, survivors);
  }
  stale.hidden = !old;
  if (old) say(stale, `${old.part ? "Part of the world list is not answering. Its worlds are" : "The world list is not answering. These worlds are"} as of ${agoWords(Date.now() - old.since)}.`);
  finder.hidden = count.hidden = frame.hidden = !listed;
  if (listed) {
    drawFinder();
    drawRows();
  } else {
    body.replaceChildren();
    drawn = new Map();
    none.hidden = below.hidden = true;
  }
  const first = playTarget(now.worlds);
  play.href = first ? worldUrl(first.address, location.href) : "#worlds";
  say(playOn, first ? `${first.name} · ${figure(first.players)} of ${figure(first.max)}` : "");
}

/** Shows `next`, and writes it in the address: a step of Back, but for the letters of a search after its first. */
function go(next: View, typed = false): void {
  const address = location.pathname + location.search + hashOf(next), same = hashOf(next) === hashOf(view);
  view = next;
  if (same || (typed && typing)) history.replaceState(null, "", address);
  else history.pushState(null, "", address);
  typing = typed;
  draw();
}

q.addEventListener("input", () => go({ ...view, q: q.value, page: 1 }, true));
q.addEventListener("blur", () => (typing = false));
// A phone's keyboard goes away at its search key.
q.addEventListener("keydown", (event) => void (event.key === "Enter" && matchMedia("(pointer: coarse)").matches && q.blur()));
type.addEventListener("change", () => go({ ...view, type: type.value === "pvp" || type.value === "pve" ? type.value : "", page: 1 }));
map.addEventListener("change", () => go({ ...view, map: map.value, page: 1 }));
room.addEventListener("change", () => go({ ...view, room: room.checked, page: 1 }));
open.addEventListener("change", () => go({ ...view, open: open.checked, page: 1 }));
clear.addEventListener("click", () => {
  go({ ...VIEW });
  q.focus();
});
heads.addEventListener("click", (event) => {
  const column = (event.target as Element).closest<HTMLElement>("th[data-column]")?.dataset.column as Column | undefined;
  if (column && (event.target as Element).closest("button")) go(sortedBy(view, column));
});
for (const press of section.querySelectorAll<HTMLElement>("[data-page]")) {
  press.addEventListener("click", () => {
    if (press.getAttribute("aria-disabled") === "true") return;
    const page = pageOf(matching(table, view).length, view.page);
    go({ ...view, page: { first: 1, previous: page.page - 1, next: page.page + 1, last: page.pages }[press.dataset.page as "first" | "previous" | "next" | "last"] });
    // The table's top comes back into sight where the page was read to its foot.
    if (finder.getBoundingClientRect().top < 0) finder.scrollIntoView({ block: "start" });
  });
}
body.addEventListener("click", (event) => {
  const target = event.target as Element, row = target.closest<HTMLTableRowElement>("tr.world"), address = row?.dataset.address;
  if (!row || !address) return;
  if (target.closest(".toggle")) {
    if (!opened.delete(address)) opened.add(address);
    drawRows();
    return;
  }
  // A press anywhere on a world with room joins it, as its name does. A press that selects words or asks for a new tab is left alone.
  const join = row.querySelector<HTMLAnchorElement>("a.join");
  if (!join || target.closest("a") || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || String(getSelection())) return;
  location.assign(join.href);
});
addEventListener("hashchange", () => {
  const named = viewOf(location.hash);
  if (!named) return;
  view = named;
  typing = false;
  draw();
});

// The columns: a tick for each but the name, kept for this shape of screen.
for (const column of COLUMNS.slice(1)) {
  const label = el("label", "tick"), tick = el("input");
  tick.type = "checkbox";
  tick.value = column;
  label.append(tick, el("span", "", HEADS[column]));
  chosen.append(label);
}
chosen.addEventListener("change", () => {
  const ticked = new Set([...chosen.querySelectorAll<HTMLInputElement>("input:checked")].map((tick) => tick.value));
  columns = COLUMNS.filter((column) => column === "name" || ticked.has(column));
  keep(columnsKey(), JSON.stringify(columns));
  drawHeads();
  // An order by a column that is gone goes back to the lobby's own.
  if (view.sort && !columns.includes(view.sort)) go({ ...view, sort: "", desc: false, page: 1 });
  else draw();
});
chooser.addEventListener("click", () => {
  chosen.hidden = !chosen.hidden;
  chooser.setAttribute("aria-expanded", String(!chosen.hidden));
});
narrow.addEventListener("change", () => {
  columns = columnsOf(kept(columnsKey()), narrow.matches);
  drawHeads();
  draw();
});
// Columns wider than the screen scroll inside the table's frame, which the keyboard can then reach.
const fitted = new ResizeObserver(() => {
  const wide = grid.offsetWidth > frame.clientWidth + 1;
  frame.classList.toggle("scrolls", wide);
  // A frame the keyboard stops on says what it is.
  for (const [name, value] of [["tabindex", "0"], ["role", "region"], ["aria-label", "The worlds table, which scrolls sideways"]] as const) {
    if (wide) frame.setAttribute(name, value);
    else frame.removeAttribute(name);
  }
});

fitted.observe(grid);
fitted.observe(frame);

drawHeads();
if (sample) {
  // Sample worlds in place of the lists: the note that says so, with the sample shown marked among its links.
  const note = at("samples");
  note.hidden = false;
  for (const link of note.querySelectorAll("a")) if (sampleNamed(new URL(link.href).search) === sample) link.setAttribute("aria-current", "page");
  now = lobby(sampleAnswers(sample, newest, Date.now()));
  table = tableOf(now.worlds);
  if (sample === "stale") old = { since: Date.now() - SAMPLE_OLD_MS, part: false };
  draw();
} else {
  /** A list being read: its last answer, how many askings in a row got none, and when it is asked again. */
  interface Reading {
    list: string;
    last?: Kept;
    failures: number;
    settled: boolean;
    asking: boolean;
    due: number;
  }
  const before = keptRead(kept(KEPT_KEY), Date.now());
  const readings = lists.map((list): Reading => ({ list, last: before[list], failures: 0, settled: false, asking: false, due: 0 }));
  let timer = 0;

  /** The lobby from each list's last answer, once every list was asked: an answer over a day old is none. */
  const show = (): void => {
    if (!readings.every((r) => r.settled)) return;
    const time = Date.now(), good = readings.map((r) => (r.last && time - r.last.at < KEPT_GOOD_MS ? r.last : undefined));
    const failed = good.filter((last, i) => last && readings[i]!.failures > 0) as Kept[];
    old = failed.length ? { since: Math.min(...failed.map((last) => last.at)), part: failed.length < good.filter(Boolean).length } : undefined;
    // A kept answer was read when it came, so it is not read again.
    now = lobbyOf(good.map((last) => last?.rows ?? null));
    table = tableOf(now.worlds);
    draw();
  };

  const ask = async (r: Reading): Promise<void> => {
    r.asking = true;
    let again: string | null = null, answer: unknown;
    try {
      const got = await fetch(r.list, { cache: "no-store", signal: AbortSignal.timeout(ANSWER_MS) });
      again = got.headers.get(AGAIN_HEADER);
      answer = got.ok ? await got.json() : undefined;
    } catch {
      answer = undefined;
    }
    const last = keptOf(answer, Date.now());
    if (last) {
      r.last = last;
      r.failures = 0;
      keep(KEPT_KEY, JSON.stringify(Object.fromEntries(readings.flatMap((each) => (each.last ? [[each.list, each.last]] : [])))));
    } else r.failures++;
    r.settled = true;
    r.asking = false;
    // The wait is spread a little, so pages that lost a list together do not come back to it together.
    r.due = Date.now() + waitAgain(again, r.failures) * 1000 * (1 + Math.random() / 10);
    show();
    wake();
  };

  /** Asks each list whose wait is over, unless nobody is looking. */
  const turn = (): void => {
    if (document.hidden) return;
    for (const r of readings) if (!r.asking && Date.now() >= r.due) void ask(r);
    wake();
  };
  const wake = (): void => {
    clearTimeout(timer);
    const waiting = readings.filter((r) => !r.asking);
    if (waiting.length) timer = setTimeout(turn, Math.max(0, Math.min(...waiting.map((r) => r.due)) - Date.now()));
  };

  document.addEventListener("visibilitychange", turn);
  // The line that says how old a list is counts on while the list stays away.
  setInterval(() => void (!document.hidden && old && show()), 30_000);
  draw();
  show();
  turn();
}
