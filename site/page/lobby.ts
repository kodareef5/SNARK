// The lobby page's list: it asks the lists site.json names, shows the state they give, and asks again every half
// minute while the page is seen. What a list says is strangers' text, so it is only ever written as text.
import { worldUrl } from "../../client/core/address.ts";
import type { Listing } from "../../client/core/directories.ts";
import { hasRoom, lobby, lobbyFilter, lobbyMaps, playTarget, typedAddress, type LobbyFilter, type LobbyState } from "../../client/core/lobby.ts";

// As often as a world announces: a list has nothing newer between.
const EVERY_MS = 60_000;
const SAID: Record<LobbyState, string> = {
  loading: "Finding worlds…",
  open: "",
  empty: "No world is online.",
  full: "Every world is full.",
  unreachable: "The world list did not answer.",
};

const at = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const section = at("worlds"), list = at("list"), said = at("said"), play = at<HTMLAnchorElement>("play"), playOn = at("play-on");
const find = at<HTMLInputElement>("find"), map = at<HTMLSelectElement>("map"), access = at<HTMLSelectElement>("access"), mode = at<HTMLSelectElement>("mode");
const lists = (section.dataset.directories ?? "").split(" ").filter(Boolean).map((d) => new URL(d, location.href).href);

let now = lobby(undefined);
let asked = 0, answered = 0, drawn = "", mapsDrawn = "";

function el<K extends keyof HTMLElementTagNameMap>(tag: K, style = "", text = ""): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  if (style) made.className = style;
  if (text) made.textContent = text;
  return made;
}

function card(w: Listing): HTMLLIElement {
  const room = hasRoom(w);
  const li = el("li", "world" + (w.featured ? " featured" : "") + (room ? "" : " full"));
  if (w.featured) li.append(el("span", "mark", "Featured"));
  const head = el("div", "world-head"), title = el("h3");
  if (room) {
    const go = el("a", "", w.name);
    go.href = worldUrl(w.address, location.href);
    title.append(go);
  } else title.textContent = w.name;
  head.append(title, el("span", "count", `${room ? "" : "Full · "}${w.players} of ${w.max}`));
  const facts = [w.map, w.pve ? "PvE" : "PvP", w.password ? "Password" : "Open", w.version ? "v" + w.version : ""];
  li.append(head, el("p", "facts", facts.filter(Boolean).join(" · ")));
  if (w.about) li.append(el("p", "about", w.about));
  const tags = Object.entries(w.tags);
  if (tags.length) {
    const row = el("ul", "tags");
    row.append(...tags.map(([name, value]) => el("li", "", `${name} ${value}`)));
    li.append(row);
  }
  if (w.discord) {
    const discord = el("a", "", "Discord");
    discord.href = w.discord;
    discord.target = "_blank";
    discord.rel = "noopener noreferrer";
    li.append(discord);
  }
  return li;
}

function draw(): void {
  section.dataset.state = now.state;
  const maps = lobbyMaps(now.worlds);
  const chosen = maps.includes(map.value) ? map.value : "";
  if (maps.join("\n") !== mapsDrawn) {
    map.replaceChildren(new Option("Any map", ""), ...maps.map((name) => new Option(name, name)));
    map.value = chosen;
    mapsDrawn = maps.join("\n");
  }
  const filter: LobbyFilter = { text: find.value, map: chosen, access: access.value as LobbyFilter["access"], mode: mode.value as LobbyFilter["mode"] };
  const shown = lobbyFilter(now.worlds, filter);
  said.textContent = now.worlds.length && !shown.length ? "No world matches." : SAID[now.state];
  const key = JSON.stringify(shown);
  if (key !== drawn) {
    // A card that held the focus keeps it through a refresh.
    const held = list.contains(document.activeElement) ? (document.activeElement as HTMLAnchorElement).href : "";
    list.replaceChildren(...shown.map(card));
    if (held) [...list.querySelectorAll("a")].find((a) => a.href === held)?.focus({ preventScroll: true });
    drawn = key;
  }
  const first = playTarget(now.worlds);
  play.href = first ? worldUrl(first.address, location.href) : "#worlds";
  playOn.textContent = first ? `${first.name} · ${first.players} of ${first.max}` : "";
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

at("filters").addEventListener("submit", (event) => event.preventDefault());
at("filters").addEventListener("input", draw);
at("join").addEventListener("submit", (event) => {
  event.preventDefault();
  try {
    location.assign(typedAddress(at<HTMLInputElement>("address").value, location.href));
  } catch (refused) {
    at("join-said").textContent = (refused as Error).message;
  }
});
setInterval(() => {
  if (!document.hidden) void refresh();
}, EVERY_MS);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && performance.now() - answered >= EVERY_MS) void refresh();
});
draw();
void refresh();
